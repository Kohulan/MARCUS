"""Fixed [nn] numbers (curator test 2026-11-30, owner: fixed numbers).

A structure's tag was its position in the review's order, so a Build (its structures sit right
after their scaffold) or a new pick moved every later number, and "Built from [58]" or a note
then pointed at another card. Now each structure gets a number once (SegmentNumber) and keeps it:

- the order numbers are given in is the review's (review_order): the paper's structures in
  (page, idx) order, each scaffold's built structures right after it, the repeats of a main
  figure after all listed structures (they have no card of their own);
- numbers are given when the paper's pages are read (no page step in flight: pages that end out
  of order cannot take each other's numbers) and its repeat links are known; a structure that
  comes later (a pick, a build, a page read again) takes the next free number;
- a structure that goes (a rebuild drops a row) takes its number with it: numbers never move.
"""

from __future__ import annotations

import uuid
from collections.abc import Collection, Mapping, Sequence

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from marcus.core.models import Paper, Segment, SegmentNumber


def review_order(
    segments: Sequence,
    built_from: Mapping[uuid.UUID, uuid.UUID],
    repeats: Collection[uuid.UUID],
) -> list[uuid.UUID]:
    """Segment ids in the review's order (frontend-v2 workspace placeBuilt + listedSegments):
    `segments` (objects with id, page, idx) in (page, idx) order, each scaffold's built
    structures right after it (in idx order), a built one whose scaffold is not listed at its
    own place; then the repeats (`repeats`: repeat segment ids)."""
    ordered = sorted(segments, key=lambda s: (s.page, s.idx))
    ids = {s.id for s in ordered}
    children: dict[uuid.UUID, list] = {}
    for s in ordered:
        scaffold = built_from.get(s.id)
        if scaffold is not None and scaffold in ids:
            children.setdefault(scaffold, []).append(s)
    listed: list[uuid.UUID] = []
    for s in ordered:
        scaffold = built_from.get(s.id)
        if scaffold is not None and scaffold in ids:
            continue  # placed after its scaffold
        listed.append(s.id)
        listed.extend(c.id for c in children.get(s.id, []))
    shown = [sid for sid in listed if sid not in repeats]
    return shown + [sid for sid in listed if sid in repeats]


async def numbers_of(db: AsyncSession, paper_id: uuid.UUID) -> dict[uuid.UUID, int]:
    rows = await db.execute(
        select(SegmentNumber.segment_id, SegmentNumber.number).where(
            SegmentNumber.paper_id == paper_id
        )
    )
    return {sid: n for sid, n in rows.all()}


async def give_numbers(
    db: AsyncSession, paper_id: uuid.UUID, order: Sequence[uuid.UUID]
) -> dict[uuid.UUID, int]:
    """The paper's numbers, after each segment of `order` that had none got the next free one
    in that order. Writes only when one is new, under a lock on the paper row (two reads at once
    give one number each), and commits. A segment deleted meanwhile gets none."""
    have = await numbers_of(db, paper_id)
    if all(sid in have for sid in order):
        return have
    await db.execute(select(Paper.id).where(Paper.id == paper_id).with_for_update())
    have = await numbers_of(db, paper_id)  # again, under the lock
    # only segments that still exist: one deleted after this read loaded it (a drawn box
    # removed, a built row dropped; both under this lock) gets no number
    missing = [sid for sid in order if sid not in have]
    alive = set(await db.scalars(select(Segment.id).where(Segment.id.in_(missing))))
    top = max(have.values(), default=0)
    for sid in order:
        if sid not in have and sid in alive:
            top += 1
            have[sid] = top
            db.add(SegmentNumber(segment_id=sid, paper_id=paper_id, number=top))
    await db.commit()
    return have
