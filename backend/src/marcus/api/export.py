"""Paper export: pick one structure per segment, then write JSON, CSV or SDF.

Choice per segment, in order: a curated SMILES/molfile (a SMILES is derived from a
curated molfile when none was given); else the prediction the card shows
(marcus.core.agreement.pick_prediction: the engines' majority, else the newest valid one of the
paper's engine, else of any engine). Segments without any
structure are left out; rejected ones too, unless `include_rejected`.

A structure with R-group placeholders (marcus.core.rgroups) stands for several compounds. It is
exported as what it is, a scaffold, never as a finished compound: every format names its labels
(JSON `rgroups`, CSV column `rgroups`, SDF property MARCUS_RGROUPS), [] / empty for none: those
its page's text names (the paper's page label index; all of them when it names none). It is
kept rather than left out, so an export still holds every structure the curator accepted.

A scaffold's R-group rows read by the local R-group model (Markush Phase 2), when it has them, go
with its segment: JSON `rgroup_rows` ({labels, rows: [{compound, groups}], truncated, model,
model_version, extracted_at}, null without), SDF property MARCUS_RGROUP_ROWS (that object as
one line of compact JSON). CSV keeps one row per structure and its columns as they are. The rows
are those of the prediction the export picks; a curated structure with R-group labels takes
those of the prediction that would be shown without the curation. They are model output, not
checked by MARCUS.

The paper's annotation (owner decision 6), when it has one, goes with every format: the JSON
file has a paper-level `annotation` object (the values shown: the curator's, else the model's;
plus the model's own), CSV rows get the organism/source fields as columns and SDF records as
properties (values joined with "; "). `annotation` is a plain dict (api.annotation.for_export).

Every record names its structure as the cards do (curator test 2026-11-30): the fixed [nn]
`number` (marcus.core.numbers), the `compound_id` printed by its drawing (a built structure: its
row's), the `compound_name` the text gives it, the paper's `doi`, the `inchikey` of its structure,
and a 1-based `page_number` (the UI's "Page 1"; `page` stays 0-based). A segment with no
structure at all (no curation, no valid reading) is a record too in JSON and CSV (source `none`,
no SMILES), so "all" holds every structure the review lists; SDF holds molecules only.

A paper with a main figure (the main_figures row) exports each compound once: a main-figure
structure and its repeats on other pages (marcus.core.main_figure) are one record with one
status (accepted if any member is, rejected only if all are, else unchecked); an accepted
record is the structure of an accepted member (the main one first). JSON names the other
members' pages on the record (`also_on_pages`, 0-based as `page`; [] for none) and the main
page on the paper (`main_figure_page`, null without one).
"""

import csv
import io
import json
import uuid
from dataclasses import dataclass, field, replace
from typing import Literal

from rdkit import Chem

from marcus.api.chem import mol_for_sdf, smiles_from_molfile
from marcus.api.read import named_on
from marcus.core.agreement import pick_prediction
from marcus.core.main_figure import chosen_member, effective_statuses, group_status, groups_of
from marcus.core.models import Curation, Paper, Prediction, Segment
from marcus.core.molfile import absolute_stereo
from marcus.core.rgroup_labels import shown_labels
from marcus.core.rgroups import rgroup_labels

ExportFormat = Literal["json", "csv", "sdf"]
ExportStatus = Literal["accepted", "all"]
Status = Literal["accepted", "rejected", "unchecked"]

MEDIA_TYPES = {
    "json": "application/json",
    "csv": "text/csv; charset=utf-8",
    "sdf": "chemical/x-mdl-sdfile",
}


@dataclass(frozen=True)
class Chosen:
    segment_id: uuid.UUID
    page: int
    idx: int
    smiles: str | None
    molfile: str | None
    source: Literal["curated", "predicted", "enumerated", "none"]
    status: Status = "unchecked"
    engine: str | None = None  # engine of the chosen prediction; None for a curated structure
    note: str | None = None
    edited: bool = False  # the curation has its own SMILES or molfile
    rgroups: tuple[str, ...] = ()  # R-group labels: a scaffold, not a finished compound
    rgroup_rows: dict | None = None  # the R-group model's rows (api.rgroups.for_export)
    also_on_pages: tuple[int, ...] = ()  # pages of the other members of its linked group
    built_from: uuid.UUID | None = None  # a built structure's scaffold segment (Markush Phase 3)
    number: int | None = None  # the fixed [nn] number (marcus.core.numbers)
    compound_id: str | None = None  # printed by its drawing; a built structure's row
    compound_name: str | None = None  # the name the text gives the compound ID
    natural: bool | None = None  # the curator's mark (curator test 2026-11-30); None: not set


@dataclass(frozen=True)
class Labels:
    """The cards' labels of the paper's segments (api.read.compound_labels, core.numbers)."""

    numbers: dict[uuid.UUID, int]
    compound_ids: dict[uuid.UUID, str]
    names: dict[uuid.UUID, str]
    # the natural/synthetic mark each segment shows (api.read.natural_shown); none: not set
    natural: dict[uuid.UUID, bool] = field(default_factory=dict)


def _labels(row: Curation | Prediction, named: list[str] | None) -> tuple[str, ...]:
    """The row's labels shown on its page (`named`: the labels the page names, shown_labels):
    of its stored labels, or of those computed for a row without (export runs in the chem
    process)."""
    labels = row.rgroups if row.rgroups is not None else rgroup_labels(row.smiles, row.molfile)
    return tuple(shown_labels(list(labels), named))


def choose(
    paper: Paper,
    segments: list[Segment],
    curations: dict[uuid.UUID, Curation],
    predictions: dict[uuid.UUID, list[Prediction]],
    include_rejected: bool = False,
    rgroup_rows: dict[uuid.UUID, dict] | None = None,
    repeat_of: dict[uuid.UUID, uuid.UUID] | None = None,
    stale: frozenset[uuid.UUID] = frozenset(),
    built_from: dict[uuid.UUID, uuid.UUID] | None = None,
    labels: Labels | None = None,
) -> list[Chosen]:
    """`segments` in (page, idx) order; `predictions` per segment, newest first; `rgroup_rows`
    per prediction id (api.rgroups.for_export); `repeat_of`: repeat segment id -> its
    main-figure segment id (api.read.repeat_links). A main structure and its repeats are one
    record, at the main one's place, with the group's status (core.main_figure.group_status);
    an accepted group's record is its accepted member (chosen_member). `stale`: inherited
    statuses that no longer hold (core.main_figure.stale_members): unchecked. `built_from`: built
    structure -> its scaffold segment (Markush Phase 3): source `enumerated` unless edited.
    `labels`: each record takes its main segment's number, compound ID and name (else its
    member's). A segment with no structure is a record with source `none`."""
    lab = labels or Labels({}, {}, {})
    built = built_from or {}
    rows_of = rgroup_rows or {}
    groups = groups_of(repeat_of or {})
    hidden = set(repeat_of or {})
    by_id = {seg.id: seg for seg in segments}
    status_of = effective_statuses({sid: c.status for sid, c in curations.items()}, stale)
    out: list[Chosen] = []
    for seg in segments:
        if seg.id in hidden:
            continue
        repeats = groups.get(seg.id, [])
        members = [seg.id, *repeats]
        status: Status = group_status([status_of.get(m) for m in members])  # type: ignore[assignment]
        if status == "rejected" and not include_rejected:
            continue
        member = by_id[chosen_member(seg.id, repeats, status_of)]
        others = {by_id[m].page for m in members if m != member.id}
        record = _record(
            paper, member, curations.get(member.id), predictions, rows_of, member.id in stale
        )
        if record is None:
            cur = curations.get(member.id)
            record = Chosen(
                segment_id=member.id, page=member.page, idx=member.idx, smiles=None,
                molfile=None, source="none", note=cur.note if cur is not None else None,
            )  # fmt: skip
        if member.id in built:
            source = "enumerated" if record.source == "predicted" else record.source
            record = replace(record, built_from=built[member.id], source=source)

        def label(of: dict, seg_id=seg.id, member_id=member.id):
            return of.get(seg_id, of.get(member_id))

        out.append(
            replace(
                record,
                status=status,
                also_on_pages=tuple(sorted(others)),
                number=label(lab.numbers),
                compound_id=label(lab.compound_ids),
                compound_name=label(lab.names),
                natural=label(lab.natural),
            )
        )
    return out


def _record(
    paper: Paper,
    seg: Segment,
    cur: Curation | None,
    predictions: dict[uuid.UUID, list[Prediction]],
    rows_of: dict[uuid.UUID, dict],
    stale: bool = False,
) -> Chosen | None:
    """One segment's record with its own status (the curated structure, else pick_prediction);
    None without a structure. `stale`: an inherited status that no longer holds, whose decided
    structure does not hold either."""
    named = named_on(paper.rgroup_text_labels, seg.page)
    status: Status = "unchecked" if cur is None else cur.status  # type: ignore[assignment]
    row = {
        "segment_id": seg.id,
        "page": seg.page,
        "idx": seg.idx,
        "status": status,
        "note": cur.note if cur is not None else None,
    }
    frozen = cur.shown_prediction_id if cur is not None and not stale else None
    pick = pick_prediction(predictions.get(seg.id, []), paper.engine, frozen)
    if cur is not None and (cur.smiles or cur.molfile):
        labels = _labels(cur, named)
        return Chosen(
            **row,
            smiles=cur.smiles or smiles_from_molfile(cur.molfile),
            molfile=cur.molfile,
            source="curated",
            edited=True,
            rgroups=labels,
            rgroup_rows=rows_of.get(pick.id) if labels and pick is not None else None,
        )
    if pick is None:
        return None
    labels = _labels(pick, named)
    return Chosen(
        **row,
        smiles=pick.smiles,
        molfile=absolute_stereo(pick.molfile),
        source="predicted",
        engine=pick.engine,
        rgroups=labels,
        rgroup_rows=rows_of.get(pick.id) if labels else None,
    )


# organism/source fields of the annotation as CSV columns and SDF properties
SOURCE_FIELDS = (
    ("organism", "organism_or_species", "MARCUS_ORGANISM"),
    ("organism_part", "organism_part", "MARCUS_ORGANISM_PART"),
    ("geo_location", "geo_location", "MARCUS_GEO_LOCATION"),
    ("kingdom", "Kingdom", "MARCUS_KINGDOM"),
)
VALUE_SEPARATOR = "; "


def _source_values(annotation: dict | None) -> list[str]:
    """The organism/source fields' shown values, joined, in SOURCE_FIELDS order ("" if none)."""
    values = (annotation or {}).get("values") or {}
    return [VALUE_SEPARATOR.join(values.get(field, [])) for _, field, _ in SOURCE_FIELDS]


def to_json(
    paper: Paper,
    chosen: list[Chosen],
    annotation: dict | None = None,
    main_figure_page: int | None = None,
) -> bytes:
    doc = {
        "paper": {
            "id": str(paper.id),
            "display_name": paper.display_name,
            "doi": paper.doi,
            "pages": paper.pages,
            "engine": paper.engine,
            "created_at": paper.created_at.isoformat(),
            "main_figure_page": main_figure_page,
        },
        "segments": [
            {
                "number": c.number,
                "compound_id": c.compound_id,
                "compound_name": c.compound_name,
                "inchikey": inchikey_of(c),
                "segment_id": str(c.segment_id),
                "page": c.page,
                "page_number": c.page + 1,
                "idx": c.idx,
                "smiles": c.smiles,
                "molfile": c.molfile,
                "source": c.source,
                "status": c.status,
                "engine": c.engine,
                "note": c.note,
                "edited": c.edited,
                "rgroups": list(c.rgroups),
                "rgroup_rows": c.rgroup_rows,
                "also_on_pages": list(c.also_on_pages),
                "built_from": str(c.built_from) if c.built_from else None,
                "natural_product": c.natural,
            }
            for c in chosen
        ],
        "annotation": annotation,
    }
    return json.dumps(doc, indent=2).encode("utf-8")


def inchikey_of(c: Chosen) -> str | None:
    """The InChIKey of the record's structure; None without one (or for a scaffold RDKit gives
    none for)."""
    mol = mol_for_sdf(c.smiles, c.molfile)
    if mol is None or mol.GetNumAtoms() == 0:
        return None
    try:
        return Chem.MolToInchiKey(mol) or None
    except Exception:  # noqa: BLE001  RDKit raises for structures InChI cannot hold
        return None


def title_of(c: Chosen) -> str:
    """An SDF record's title: the compound's name, else its ID, else its tag, else the segment."""
    if c.compound_name:
        return c.compound_name
    if c.compound_id:
        return f"Compound {c.compound_id}"
    return f"[{c.number:02d}]" if c.number is not None else str(c.segment_id)


_FORMULA_START = ("=", "+", "-", "@", "\t", "\r")


def csv_cell(value: object) -> str:
    """A spreadsheet must not run a cell as a formula: prefix risky starts with a quote."""
    text = "" if value is None else str(value)
    return "'" + text if text.startswith(_FORMULA_START) else text


# the columns before 2026-11-30 keep their places (scripts read them by position); the cards'
# labels come after them
CSV_HEADER = [
    "segment_id", "page", "idx", "smiles", "status", "engine", "note", "edited", "source",
    *(column for column, _, _ in SOURCE_FIELDS), "rgroups", "built_from",
    "number", "compound_id", "compound_name", "inchikey", "doi", "page_number",
    "natural_product",
]  # fmt: skip


def to_csv(chosen: list[Chosen], annotation: dict | None = None, doi: str | None = None) -> bytes:
    buf = io.StringIO()
    writer = csv.writer(buf, lineterminator="\n")
    writer.writerow(CSV_HEADER)
    source = _source_values(annotation)
    for c in chosen:
        row = [
            c.segment_id, c.page, c.idx, c.smiles, c.status, c.engine, c.note,
            "true" if c.edited else "false", c.source, *source, VALUE_SEPARATOR.join(c.rgroups),
            c.built_from, c.number, c.compound_id, c.compound_name, inchikey_of(c), doi,
            c.page + 1, "" if c.natural is None else ("true" if c.natural else "false"),
        ]  # fmt: skip
        writer.writerow([csv_cell(v) for v in row])
    return buf.getvalue().encode("utf-8")


def sdf_text(value: str) -> str:
    """One line of an SDF data field: every line break becomes one space, and the text never
    starts with `$$$$` (a record end). A blank line would end the field, `$$$$` the record."""
    text = value.replace("\r\n", " ").replace("\r", " ").replace("\n", " ")
    return " " + text if text.startswith("$$$$") else text


def rgroup_rows_json(rows: dict) -> str:
    """The rows object as one line of compact JSON (no raw line break: JSON escapes them)."""
    return json.dumps(rows, ensure_ascii=False, separators=(",", ":"))


def to_sdf(chosen: list[Chosen], annotation: dict | None = None, doi: str | None = None) -> bytes:
    """One record per segment RDKit can build a molecule for; RDKit writes every record."""
    buf = io.StringIO()
    writer = Chem.SDWriter(buf)
    source = [
        (prop, value)
        for (_, _, prop), value in zip(SOURCE_FIELDS, _source_values(annotation), strict=True)
        if value
    ]
    for c in chosen:
        mol = mol_for_sdf(c.smiles, c.molfile)
        if mol is None:
            continue
        mol.SetProp("_Name", sdf_text(title_of(c)))
        if c.number is not None:
            mol.SetIntProp("MARCUS_NUMBER", c.number)
        if c.compound_id:
            mol.SetProp("MARCUS_COMPOUND_ID", sdf_text(c.compound_id))
        if c.compound_name:
            mol.SetProp("MARCUS_COMPOUND_NAME", sdf_text(c.compound_name))
        if doi:
            mol.SetProp("MARCUS_DOI", sdf_text(doi))
        if key := inchikey_of(c):
            mol.SetProp("MARCUS_INCHIKEY", key)
        mol.SetProp("segment_id", str(c.segment_id))
        mol.SetIntProp("page", c.page)
        mol.SetIntProp("page_number", c.page + 1)
        mol.SetIntProp("idx", c.idx)
        mol.SetProp("MARCUS_STATUS", c.status)
        if c.engine is not None:
            mol.SetProp("MARCUS_ENGINE", sdf_text(c.engine))
        if c.note is not None:
            mol.SetProp("MARCUS_NOTE", sdf_text(c.note))
        mol.SetProp("MARCUS_EDITED", "true" if c.edited else "false")
        if c.rgroups:
            mol.SetProp("MARCUS_RGROUPS", sdf_text(VALUE_SEPARATOR.join(c.rgroups)))
        if c.rgroup_rows is not None:
            mol.SetProp("MARCUS_RGROUP_ROWS", sdf_text(rgroup_rows_json(c.rgroup_rows)))
        if c.built_from is not None:
            mol.SetProp("MARCUS_BUILT_FROM", str(c.built_from))
        if c.natural is not None:
            mol.SetProp("MARCUS_NATURAL_PRODUCT", "true" if c.natural else "false")
        for prop, value in source:
            mol.SetProp(prop, sdf_text(value))
        writer.write(mol)
    writer.close()
    return buf.getvalue().encode("utf-8")


def build(
    fmt: ExportFormat,
    paper: Paper,
    segments: list[Segment],
    curations: dict[uuid.UUID, Curation],
    predictions: dict[uuid.UUID, list[Prediction]],
    status: ExportStatus | None = None,
    annotation: dict | None = None,
    rgroup_rows: dict[uuid.UUID, dict] | None = None,
    repeat_of: dict[uuid.UUID, uuid.UUID] | None = None,
    main_figure_page: int | None = None,
    stale: frozenset[uuid.UUID] = frozenset(),
    built_from: dict[uuid.UUID, uuid.UUID] | None = None,
    labels: Labels | None = None,
) -> bytes:
    """choose + render: all the RDKit work of an export (molfile to SMILES, SDF records), for
    marcus.api.chempool (RDKit holds the GIL; the rows travel pickled, detached)."""
    status = status or ("accepted" if fmt == "sdf" else "all")
    chosen = choose(
        paper, segments, curations, predictions, include_rejected=status == "all",
        rgroup_rows=rgroup_rows, repeat_of=repeat_of, stale=stale, built_from=built_from,
        labels=labels,
    )  # fmt: skip
    if status == "accepted":
        chosen = [c for c in chosen if c.status == "accepted"]
    if fmt == "json":
        return to_json(paper, chosen, annotation, main_figure_page)
    if fmt == "csv":
        return to_csv(chosen, annotation, paper.doi)
    return to_sdf(chosen, annotation, paper.doi)
