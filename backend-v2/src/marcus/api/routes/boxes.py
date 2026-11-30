"""Boxes the curator draws (curator test 2026-11-30, marcus.core.boxes): a new box on a page,
a redraw, the removal of a drawn box. 409 {"detail": code} for a change the rules refuse, 422
for a bbox outside the page or too small."""

import asyncio
import uuid

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field, StrictInt
from sqlalchemy.ext.asyncio import AsyncSession

from marcus.api.box_version import BoxParam, parse_box
from marcus.api.deps import current_owner, get_owned_paper, get_owned_segment, not_found, work_ip
from marcus.core.boxes import (
    BadBox,
    BoxRefused,
    add_box,
    check_add,
    check_redraw,
    cut_crop,
    delete_box,
    redraw_box,
)
from marcus.core.db import get_db
from marcus.core.models import Owner

router = APIRouter(tags=["boxes"])


class BoxIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    # [x0, y0, x1, y1] in pixels of the 300 DPI page PNG
    bbox: list[StrictInt] = Field(min_length=4, max_length=4)


class BoxOut(BaseModel):
    id: uuid.UUID
    page: int
    idx: int
    bbox: list[int]


def _bad_box(err: BadBox) -> HTTPException:
    return HTTPException(
        status_code=422, detail=[{"type": "value_error", "loc": ["body", "bbox"], "msg": str(err)}]
    )


async def _cut(paper_id: uuid.UUID, page: int, bbox: list[int]) -> tuple[str, tuple[int, int]]:
    """The crop, cut in a thread before the paper is locked (image work never holds the lock
    or the event loop)."""
    try:
        return await asyncio.to_thread(cut_crop, paper_id, page, bbox)
    except BoxRefused as err:
        raise HTTPException(status_code=409, detail=err.code) from None
    except BadBox as err:
        raise _bad_box(err) from None


async def _ask(db: AsyncSession, rules) -> None:
    """The rules first, without a lock: a refused change cuts no crop (it would stay as an
    orphan file). The change checks them again under the lock."""
    try:
        await db.run_sync(rules)
    except BoxRefused as err:
        await db.rollback()
        raise HTTPException(status_code=409, detail=err.code) from None
    except ValueError:
        await db.rollback()
        raise not_found() from None


async def _run(db: AsyncSession, change):
    try:
        out = await db.run_sync(change)
    except BoxRefused as err:
        await db.rollback()
        raise HTTPException(status_code=409, detail=err.code) from None
    except BadBox as err:
        await db.rollback()
        raise _bad_box(err) from None
    except ValueError:
        await db.rollback()
        raise not_found() from None
    await db.commit()
    return out


@router.post("/papers/{paper_id}/pages/{n}/segments", status_code=201, response_model=BoxOut)
async def new_box(
    paper_id: uuid.UUID,
    n: int,
    body: BoxIn,
    request: Request,
    owner: Owner = Depends(current_owner),
    db: AsyncSession = Depends(get_db),
) -> BoxOut:
    paper = await get_owned_paper(db, owner, paper_id)
    if paper.pages is None or not 0 <= n < paper.pages:
        raise not_found()
    ip = work_ip(request)
    await _ask(db, lambda s: check_add(s, paper.id, n))
    crop = await _cut(paper.id, n, list(body.bbox))
    seg = await _run(db, lambda s: add_box(s, paper.id, n, list(body.bbox), ip, crop))
    return BoxOut(id=seg.id, page=seg.page, idx=seg.idx, bbox=list(seg.bbox))


@router.put("/segments/{segment_id}/bbox", response_model=BoxOut)
async def redraw(
    segment_id: uuid.UUID,
    body: BoxIn,
    request: Request,
    box: str | None = BoxParam,
    owner: Owner = Depends(current_owner),
    db: AsyncSession = Depends(get_db),
) -> BoxOut:
    segment, _ = await get_owned_segment(db, owner, segment_id)
    ip = work_ip(request)
    seen = parse_box(box)
    await _ask(db, lambda s: check_redraw(s, segment.id, seen))
    crop = await _cut(segment.paper_id, segment.page, list(body.bbox))
    seg = await _run(db, lambda s: redraw_box(s, segment.id, list(body.bbox), ip, seen, crop))
    return BoxOut(id=seg.id, page=seg.page, idx=seg.idx, bbox=list(seg.bbox))


@router.delete("/segments/{segment_id}", status_code=204)
async def remove_box(
    segment_id: uuid.UUID,
    owner: Owner = Depends(current_owner),
    db: AsyncSession = Depends(get_db),
) -> Response:
    segment, _ = await get_owned_segment(db, owner, segment_id)
    await _run(db, lambda s: delete_box(s, segment.id))
    return Response(status_code=204)
