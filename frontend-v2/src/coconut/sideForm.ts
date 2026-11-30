// The COCONUT side form of the Paper view (owner decision 2026-11-25): one accepted structure,
// its form filled as far as MARCUS knows, and the same content as MARCUS JSON. Pure.
import type { PaperDetail, RgroupRow, SegmentOut } from "../api/types";
import { structureTag } from "../ui/tag";
import { heldReason } from "./held";
import { type BuiltFrom, drawingUrl, structureStart } from "./start";
import type { OrganismDraft, PaperFields, StructureFields, SubmitStructure } from "./types";
import { shownStructure } from "../workspace/cardState";
import { type CoconutStart, heldLabels, submissionTitle } from "../workspace/coconutList";

export type { BuiltFrom };

/** What can be sent now; null with the reason when it cannot (not accepted, R-groups, none). */
export type SideStructure =
  | { structure: SubmitStructure; heldReason: null }
  | { structure: null; heldReason: string };

/** The form's starting values. */
export type SideStart = { paper: PaperFields; fields: StructureFields };

/**
 * What the curator typed in a side form, kept while the paper is open so a closed form opens
 * again as it was left. `startOrganisms`: the organisms it started with (late ones still fill
 * untouched organisms).
 */
export type SideDraft = SideStart & { startOrganisms: OrganismDraft[] };

/** The structure the card shows now (an edit or a new read counts), by the batch form's rule. */
export function sideStructure(segment: SegmentOut, n: number, paperEngine: string): SideStructure {
  if (segment.curation?.status !== "accepted") {
    return { structure: null, heldReason: `Accept ${structureTag(n)} to send it` };
  }
  const { smiles, labels } = heldLabels(segment, paperEngine);
  if (labels.length > 0) {
    return { structure: null, heldReason: heldReason({ segmentId: segment.id, n, rgroups: labels }) };
  }
  if (!smiles) return { structure: null, heldReason: "No structure to send" };
  return { structure: { segmentId: segment.id, n, smiles, drawing: drawingUrl(segment) }, heldReason: null };
}

export function sideStart(
  segment: SegmentOut,
  paper: PaperDetail,
  start: CoconutStart,
  built: BuiltFrom | null,
  row: RgroupRow | null,
): SideStart {
  return {
    paper: {
      title: submissionTitle({ firstAuthor: paper.first_author, year: paper.year }),
      doi: paper.doi ?? "",
      evidence: paper.title ?? "",
      comment: "",
      organisms: start.organisms,
    },
    fields: structureStart(segment, built, row),
  };
}

/** The form as MARCUS JSON ("marcus-coconut-1"): exactly what it shows, for this structure. */
export function marcusJson(
  paper: PaperDetail,
  segment: SegmentOut,
  structure: SubmitStructure,
  paperFields: PaperFields,
  fields: StructureFields,
  built: BuiltFrom | null,
  row: RgroupRow | null,
) {
  const { molfile, rgroups } = shownStructure(segment, paper.engine);
  return {
    format: "marcus-coconut-1",
    paper: { id: paper.id, doi: paper.doi, title: paper.title, display_name: paper.display_name },
    structure: {
      segment_id: segment.id,
      tag: structureTag(structure.n),
      page: segment.page + 1,
      compound_id: segment.compound_id ?? null,
      name: fields.name.trim(),
      smiles: structure.smiles,
      molfile,
      rgroups,
      built_from: built
        ? { tag: structureTag(built.n), row: row?.compound ?? null, groups: row?.groups ?? null }
        : null,
    },
    coconut: {
      title: paperFields.title,
      evidence: paperFields.evidence,
      comment: paperFields.comment,
      organisms: paperFields.organisms,
      structural_comments: fields.structuralComments,
      // as the report COCONUT gets (buildReport): the DOI; the compound ID is structure.compound_id
      reference_id: paperFields.doi.trim(),
      link: "",
    },
  };
}

/** marcus-coconut-<paper id start>-<compound ID or nn>.json */
export function jsonFileName(paperId: string, compoundId: string | null | undefined, n: number): string {
  const what = (compoundId ?? "").replace(/[^A-Za-z0-9._-]/g, "") || structureTag(n).slice(1, -1);
  return `marcus-coconut-${paperId.split("-")[0]}-${what}.json`;
}
