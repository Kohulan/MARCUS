"""A scaffold's R-group rows as the curator edits them (curator test 2026-11-30): GET gives the
edited rows, else the shown reading's extracted rows, else none; PUT saves edited rows; DELETE
goes back to the extracted ones. Build uses edited rows first (marcus.api.routes.segments)."""

import uuid
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from marcus.api.box_version import BoxParam, check_boxes, lock_paper, parse_box
from marcus.api.deps import current_owner, get_owned_segment
from marcus.core.agreement import shown_prediction
from marcus.core.db import get_db
from marcus.core.models import (
    CuratedRgroupRows,
    Curation,
    Owner,
    Prediction,
    RgroupExtraction,
    Segment,
)
from marcus.core.rgroup_labels import is_label

router = APIRouter(tags=["rgroups"])

MAX_ROWS = 200
MAX_TEXT = 200
MAX_LABELS = 30


class RgroupRowIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    compound: str = Field(max_length=MAX_TEXT)
    groups: dict[str, str] = Field(max_length=MAX_LABELS)

    @field_validator("compound")
    @classmethod
    def _compound(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("a compound name or number")
        return v

    @field_validator("groups")
    @classmethod
    def _groups(cls, v: dict[str, str]) -> dict[str, str]:
        out = {}
        for label, value in v.items():
            label = label.strip()
            if not is_label(label):
                raise ValueError(f"not an R-group label: {label[:20]}")
            if len(value) > MAX_TEXT:
                raise ValueError(f"at most {MAX_TEXT} characters")
            out[label] = value.strip()
        return out


class RgroupRowsIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    rows: list[RgroupRowIn] = Field(max_length=MAX_ROWS)

    @field_validator("rows")
    @classmethod
    def _unique(cls, v: list[RgroupRowIn]) -> list[RgroupRowIn]:
        names = [r.compound for r in v]
        if len(set(names)) != len(names):
            raise ValueError("each compound once")
        return v


class RgroupRowsOut(BaseModel):
    rows: list[dict]
    edited: bool


async def extracted_rows(
    db: AsyncSession, segment: Segment, paper_engine: str
) -> list[dict] | None:
    """The shown reading's extracted rows (a done extraction), else None."""
    predictions = list(
        await db.scalars(
            select(Prediction)
            .where(Prediction.segment_id == segment.id)
            .order_by(Prediction.created_at.desc(), Prediction.id)
        )
    )
    curation = await db.get(Curation, segment.id)
    frozen = curation.shown_prediction_id if curation is not None else None
    shown = shown_prediction(predictions, paper_engine, frozen)
    extraction = await db.get(RgroupExtraction, shown.id) if shown is not None else None
    if extraction is None or extraction.status != "done" or not extraction.rows:
        return None
    return list(extraction.rows)


@router.get("/segments/{segment_id}/rgroup-rows", response_model=RgroupRowsOut)
async def get_rows(
    segment_id: uuid.UUID,
    owner: Owner = Depends(current_owner),
    db: AsyncSession = Depends(get_db),
) -> RgroupRowsOut:
    segment, paper = await get_owned_segment(db, owner, segment_id)
    edited = await db.get(CuratedRgroupRows, segment.id)
    if edited is not None:
        return RgroupRowsOut(rows=list(edited.rows), edited=True)
    return RgroupRowsOut(rows=await extracted_rows(db, segment, paper.engine) or [], edited=False)


@router.put("/segments/{segment_id}/rgroup-rows", response_model=RgroupRowsOut)
async def put_rows(
    segment_id: uuid.UUID,
    body: RgroupRowsIn,
    box: str | None = BoxParam,
    owner: Owner = Depends(current_owner),
    db: AsyncSession = Depends(get_db),
) -> RgroupRowsOut:
    segment, paper = await get_owned_segment(db, owner, segment_id)
    await lock_paper(db, paper.id)
    await check_boxes(db, [(segment.id, parse_box(box))])
    rows = [{"compound": r.compound, "groups": r.groups} for r in body.rows]
    edited = await db.get(CuratedRgroupRows, segment.id)
    if edited is None:
        db.add(CuratedRgroupRows(segment_id=segment.id, rows=rows))
    else:
        edited.rows = rows
        edited.updated_at = datetime.now(UTC)
    await db.commit()
    return RgroupRowsOut(rows=rows, edited=True)


@router.delete("/segments/{segment_id}/rgroup-rows", status_code=204)
async def reset_rows(
    segment_id: uuid.UUID,
    box: str | None = BoxParam,
    owner: Owner = Depends(current_owner),
    db: AsyncSession = Depends(get_db),
) -> Response:
    segment, paper = await get_owned_segment(db, owner, segment_id)
    await lock_paper(db, paper.id)
    await check_boxes(db, [(segment.id, parse_box(box))])
    edited = await db.get(CuratedRgroupRows, segment.id)
    if edited is not None:
        await db.delete(edited)
        await db.commit()
    return Response(status_code=204)
