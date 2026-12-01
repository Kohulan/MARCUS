"""The box a card showed, sent with a save (curator test follow-up 2026-11-30): a second tab still
showing a box that was redrawn must not decide, mark or edit the new crop with what it saw. The
client sends `?box=x0,y0,x1,y1` (or `box` per bulk item); after the paper lock, a box that is not
the segment's box now answers 409 "box_changed". Without it, a save goes through as before."""

import uuid
from collections.abc import Iterable

from fastapi import HTTPException, Query
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from marcus.core.models import Paper, Segment

BOX_CHANGED = "box_changed"

BoxParam = Query(
    None,
    pattern=r"^\d{1,6},\d{1,6},\d{1,6},\d{1,6}$",
    description="The box the card showed (x0,y0,x1,y1): 409 box_changed when it was redrawn",
)


def parse_box(box: str | None) -> list[int] | None:
    return None if box is None else [int(v) for v in box.split(",")]


async def lock_paper(db: AsyncSession, paper_id: uuid.UUID) -> None:
    """The paper lock every box change takes (marcus.core.boxes): saves wait for a redraw."""
    await db.execute(select(Paper.id).where(Paper.id == paper_id).with_for_update())


async def check_boxes(db: AsyncSession, seen: Iterable[tuple[uuid.UUID, list[int] | None]]) -> None:
    """409 box_changed when a segment's box is not the one its card showed. Call under the
    paper lock (a redraw holds it while it changes the box)."""
    wanted = {sid: box for sid, box in seen if box is not None}
    if not wanted:
        return
    rows = await db.execute(select(Segment.id, Segment.bbox).where(Segment.id.in_(wanted)))
    for sid, bbox in rows.all():
        if list(bbox) != wanted[sid]:
            raise HTTPException(status_code=409, detail=BOX_CHANGED)
