"""Boxes the curator draws (curator test 2026-11-30): a new box on a page, a redrawn box, the
removal of a drawn box. A drawn box is a structure like any other: its crop is cut from the 300 DPI
page PNG (the segmenter's crop store, by sha256), the engines read it, it gets a [nn] number. A
redraw keeps the segment (id, number) and drops everything that came from the old crop. Every
function locks the paper first and checks its rules under that lock (PUT curation takes the same
lock, so no decision lands mid-redraw). Caller commits.

Drawn boxes take idx DRAWN_IDX..MAX_SEGMENTS_PER_PAGE-1 on their page (apart from the
segmenter's, from 0, and the built structures', from BUILT_IDX); a drawn_segments row marks
them (and redrawn ones), so the segmentation cache leaves them out."""

import hashlib
import io
import uuid
from datetime import UTC, datetime

from PIL import Image
from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session

from marcus.core.built import is_built_idx, touched
from marcus.core.enums import PaperStatus, StepKind, StepStatus
from marcus.core.locks import lock_row
from marcus.core.models import (
    BuiltSegment,
    CuratedRgroupRows,
    Curation,
    DrawingFlag,
    DrawnSegment,
    InheritedStatus,
    NaturalMark,
    Paper,
    Prediction,
    RgroupExtraction,
    ScaffoldBuild,
    Segment,
    Step,
)
from marcus.core.storage import page_image_path, segment_crop_path, write_atomic

DRAWN_IDX = 900
MAX_IDX = 1000  # marcus.core.pipeline.MAX_SEGMENTS_PER_PAGE: ocsr seq = page * 1000 + idx
MIN_SIDE = 16  # px of the 300 DPI page
ACTIVE = (StepStatus.PENDING.value, StepStatus.QUEUED.value, StepStatus.RUNNING.value)


class BoxRefused(Exception):
    """A box change the rules refuse; `code` is the API's 409 detail."""

    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


class BadBox(ValueError):
    """The bbox is outside the page or too small (the API's 422)."""


def _paper(session: Session, paper_id: uuid.UUID) -> Paper:
    paper = lock_row(session, Paper, paper_id)
    if paper is None or paper.status == PaperStatus.DELETED.value:
        raise ValueError("paper not found")
    return paper


def _page_png(paper_id: uuid.UUID, page: int) -> Image.Image:
    path = page_image_path(paper_id, page)
    if not path.is_file():
        raise BoxRefused("not_rendered")
    img = Image.open(path)
    img.load()
    return img


def check_bbox(bbox: list[int], width: int, height: int) -> list[int]:
    """[x0, y0, x1, y1] inside the page, x0 < x1 and y0 < y1, each side at least MIN_SIDE."""
    if len(bbox) != 4 or not all(isinstance(v, int) for v in bbox):
        raise BadBox("bbox: four whole numbers")
    x0, y0, x1, y1 = bbox
    if not (0 <= x0 < x1 <= width and 0 <= y0 < y1 <= height):
        raise BadBox("bbox: inside the page, x0 < x1, y0 < y1")
    if x1 - x0 < MIN_SIDE or y1 - y0 < MIN_SIDE:
        raise BadBox(f"bbox: each side at least {MIN_SIDE} px")
    return [x0, y0, x1, y1]


def cut_crop(paper_id: uuid.UUID, page: int, bbox: list[int]) -> tuple[str, tuple[int, int]]:
    """Check the bbox against the page and store its crop: (sha256, page size). File work only,
    no database: the routes run it in a thread before they lock the paper. Raises BadBox,
    BoxRefused("not_rendered")."""
    img = _page_png(paper_id, page)
    box = check_bbox(bbox, *img.size)
    return _cut(paper_id, img, box), img.size


def _crop(
    paper_id: uuid.UUID, page: int, bbox: list[int], crop: tuple[str, tuple[int, int]] | None
) -> tuple[list[int], str]:
    """The checked box and its crop's sha: from `crop` (cut before the lock) or cut now."""
    if crop is None:
        crop = cut_crop(paper_id, page, bbox)
    sha, size = crop
    return check_bbox(bbox, *size), sha


def _cut(paper_id: uuid.UUID, img: Image.Image, bbox: list[int]) -> str:
    """The crop as the segmenter stores one (PNG, by sha256 in the paper's crop store)."""
    buf = io.BytesIO()
    img.convert("RGB").crop(tuple(bbox)).save(buf, format="PNG")
    data = buf.getvalue()
    sha = hashlib.sha256(data).hexdigest()
    write_atomic(segment_crop_path(paper_id, sha), data)
    return sha


def _segmented(session: Session, paper: Paper, page: int) -> bool:
    """The page has its boxes: segments (from the segmenter or its cache), or a done
    segment_page step that found none."""
    if session.execute(
        select(Segment.id).where(Segment.paper_id == paper.id, Segment.page == page).limit(1)
    ).first():
        return True
    return (
        session.execute(
            select(Step.id)
            .where(
                Step.paper_id == paper.id,
                Step.page == page,
                Step.kind == StepKind.SEGMENT_PAGE.value,
                Step.status == StepStatus.DONE.value,
            )
            .limit(1)
        ).first()
        is not None
    )


def _decided(session: Session, segment_id: uuid.UUID) -> bool:
    """A decision made on this card stands: accepted or rejected. A status inherited from the
    main figure is none: it shows as To check while it does not hold, and where it holds the card
    shows the main figure's decision with no Redraw (the UI hides it); a redraw through the API
    ends it, as the new crop must be decided on its own."""
    if session.get(InheritedStatus, segment_id) is not None:
        return False
    cur = session.get(Curation, segment_id)
    return cur is not None and cur.status in ("accepted", "rejected")


def _cancel_reads(session: Session, segment_id: uuid.UUID) -> None:
    """The segment's waiting and running steps (OCSR, R-groups) stop; a late result of one is
    dropped by complete_step / fail_step (the step is finished)."""
    session.execute(
        update(Step)
        .where(Step.segment_id == segment_id, Step.status.in_(ACTIVE))
        .values(status=StepStatus.CANCELLED.value, finished_at=datetime.now(UTC))
        .execution_options(synchronize_session="fetch")
    )


def _queue_reads(session: Session, paper: Paper, segment: Segment, started_ip: str | None) -> None:
    from marcus.core import pipeline  # the planner imports this module's callers

    pipeline.read_steps(session, paper, [segment])
    pipeline.reopen(paper, started_ip)


def add_box(
    session: Session,
    paper_id: uuid.UUID,
    page: int,
    bbox: list[int],
    started_ip: str | None = None,
    crop: tuple[str, tuple[int, int]] | None = None,
) -> Segment:
    """A new box on a segmented page: a new segment (drawn), its crop, an unchecked curation, its
    OCSR steps (whatever the paper's ocsr_mode). Raises ValueError (no such paper or page),
    BadBox, BoxRefused("not_segmented" | "too_many" | "not_rendered")."""
    paper = _paper(session, paper_id)
    if paper.pages is None or not 0 <= page < paper.pages:
        raise ValueError("page not found")
    if not _segmented(session, paper, page):
        raise BoxRefused("not_segmented")
    box, sha = _crop(paper.id, page, bbox, crop)
    free = _free_idx(session, paper, page)
    if free is None:
        raise BoxRefused("too_many")
    segment = Segment(paper_id=paper.id, page=page, idx=free, bbox=box, image_sha256=sha)
    session.add(segment)
    session.flush()
    session.add_all(
        [DrawnSegment(segment_id=segment.id), Curation(segment_id=segment.id, status="unchecked")]
    )
    _queue_reads(session, paper, segment, started_ip)
    session.flush()
    return segment


def _free_idx(session: Session, paper: Paper, page: int) -> int | None:
    """The first free drawn idx on the page (DRAWN_IDX..MAX_IDX-1); None when all are taken."""
    used = set(
        session.execute(
            select(Segment.idx).where(
                Segment.paper_id == paper.id,
                Segment.page == page,
                Segment.idx >= DRAWN_IDX,
                Segment.idx < MAX_IDX,
            )
        ).scalars()
    )
    return next((i for i in range(DRAWN_IDX, MAX_IDX) if i not in used), None)


def _built_children(session: Session, segment_id: uuid.UUID) -> list[uuid.UUID]:
    return list(
        session.execute(
            select(BuiltSegment.segment_id).where(BuiltSegment.scaffold_segment_id == segment_id)
        ).scalars()
    )


def _is_candidate(session: Session, paper: Paper, segment: Segment) -> bool:
    """A pick-mode box not picked: no OCSR step but cancelled ones (marcus.core.picks)."""
    if paper.ocsr_mode != "pick":
        return False
    return (
        session.execute(
            select(Step.id)
            .where(
                Step.segment_id == segment.id,
                Step.kind == StepKind.OCSR.value,
                Step.status != StepStatus.CANCELLED.value,
            )
            .limit(1)
        ).first()
        is None
    )


def _redraw_rules(
    session: Session, paper: Paper, segment: Segment, seen: list[int] | None
) -> list[uuid.UUID]:
    """The rules a redraw must pass (BoxRefused otherwise); its built children."""
    if seen is not None and list(segment.bbox) != list(seen):
        raise BoxRefused("box_changed")  # redrawn meanwhile (another tab)
    if is_built_idx(segment.idx):
        raise BoxRefused("built")
    if _decided(session, segment.id):
        raise BoxRefused("decided")
    if _is_candidate(session, paper, segment):
        raise BoxRefused("candidate")
    children = _built_children(session, segment.id)
    if children:
        curations = {
            c.segment_id: c
            for c in session.execute(
                select(Curation).where(Curation.segment_id.in_(children))
            ).scalars()
        }
        inherited = set(
            session.execute(
                select(InheritedStatus.segment_id).where(InheritedStatus.segment_id.in_(children))
            ).scalars()
        )
        marked = set(
            session.execute(
                select(NaturalMark.segment_id).where(NaturalMark.segment_id.in_(children))
            ).scalars()
        )
        if any(touched(curations.get(c), c in inherited, c in marked) for c in children):
            raise BoxRefused("built_touched")
    return children


def check_redraw(session: Session, segment_id: uuid.UUID, seen: list[int] | None = None) -> None:
    """The redraw rules without a lock, so a refused redraw cuts no crop (the route asks first;
    redraw_box checks them again under the lock). Raises ValueError, BoxRefused."""
    segment = session.get(Segment, segment_id)
    paper = session.get(Paper, segment.paper_id) if segment is not None else None
    if segment is None or paper is None or paper.status == PaperStatus.DELETED.value:
        raise ValueError("segment not found")
    _redraw_rules(session, paper, segment, seen)


def check_add(session: Session, paper_id: uuid.UUID, page: int) -> None:
    """The new-box rules without a lock (no crop cut for a refused one). Raises BoxRefused."""
    paper = session.get(Paper, paper_id)
    if paper is None or paper.status == PaperStatus.DELETED.value:
        raise ValueError("paper not found")
    if not _segmented(session, paper, page):
        raise BoxRefused("not_segmented")
    if _free_idx(session, paper, page) is None:
        raise BoxRefused("too_many")


def redraw_box(
    session: Session,
    segment_id: uuid.UUID,
    bbox: list[int],
    started_ip: str | None = None,
    seen: list[int] | None = None,
    crop: tuple[str, tuple[int, int]] | None = None,
) -> Segment:
    """Redraw a box in place (same id, page, idx and [nn] number): its new crop, drawn; the old
    crop's predictions, R-group readings and edited rows, drawing flag, frozen prediction and the
    curator's own structure go (the note and the natural mark stay); its waiting reads stop and
    new ones are queued; untouched built children go. Crop files are never deleted (shared by
    sha). Raises ValueError (no such segment), BadBox, BoxRefused("decided" | "built" |
    "built_touched" | "candidate" | "not_rendered")."""
    found = session.get(Segment, segment_id)
    if found is None:
        raise ValueError("segment not found")
    paper = _paper(session, found.paper_id)
    segment = lock_row(session, Segment, segment_id)
    if segment is None:
        raise ValueError("segment not found")
    children = _redraw_rules(session, paper, segment, seen)
    box, sha = _crop(paper.id, segment.page, bbox, crop)

    # the segmenter's box, crop and flag, kept for the segmentation cache (first redraw only)
    if session.get(DrawnSegment, segment.id) is None:
        flagged = session.get(DrawingFlag, segment.id) is not None
        session.add(
            DrawnSegment(
                segment_id=segment.id,
                orig_bbox=list(segment.bbox),
                orig_sha256=segment.image_sha256,
                orig_check_drawing=flagged,
            )
        )
    # a status copied from the main figure was for the old crop
    inherited = session.get(InheritedStatus, segment.id)
    if inherited is not None:
        session.delete(inherited)
    _cancel_reads(session, segment.id)
    predictions = select(Prediction.id).where(Prediction.segment_id == segment.id)
    session.execute(
        delete(RgroupExtraction)
        .where(RgroupExtraction.prediction_id.in_(predictions))
        .execution_options(synchronize_session=False)
    )
    cur = session.get(Curation, segment.id)
    if cur is not None:
        cur.smiles = None
        cur.molfile = None
        cur.rgroups = None
        cur.shown_prediction_id = None
        if inherited is not None:
            cur.status = "unchecked"
        cur.updated_at = datetime.now(UTC)
        session.flush()
    for model in (Prediction, CuratedRgroupRows, DrawingFlag, ScaffoldBuild):
        column = model.scaffold_segment_id if model is ScaffoldBuild else model.segment_id
        session.execute(
            delete(model).where(column == segment.id).execution_options(synchronize_session=False)
        )
    if children:
        session.execute(
            delete(Segment)
            .where(Segment.id.in_(children))
            .execution_options(synchronize_session=False)
        )
    segment.bbox = box
    segment.image_sha256 = sha
    session.flush()
    _queue_reads(session, paper, segment, started_ip)
    session.flush()
    return segment


def delete_box(session: Session, segment_id: uuid.UUID) -> None:
    """Remove a box the curator drew (a new box, not a redrawn segmenter box), undecided, with no
    built children. Raises ValueError (no such segment), BoxRefused("not_drawn" | "decided" |
    "built")."""
    found = session.get(Segment, segment_id)
    if found is None:
        raise ValueError("segment not found")
    paper = _paper(session, found.paper_id)
    segment = lock_row(session, Segment, segment_id)
    if segment is None:
        raise ValueError("segment not found")
    if not (DRAWN_IDX <= segment.idx < MAX_IDX) or session.get(DrawnSegment, segment.id) is None:
        raise BoxRefused("not_drawn")
    if _decided(session, segment.id):
        raise BoxRefused("decided")
    if _built_children(session, segment.id):
        raise BoxRefused("built")
    _cancel_reads(session, segment.id)
    session.delete(segment)
    session.flush()
    # its reads may have been the paper's last work (a box drawn on a done paper reopens it)
    from marcus.core import pipeline

    pipeline.finish_check(session, paper)
