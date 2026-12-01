"""Curator test 2026-11-30: the curator's natural/synthetic mark (PUT /segments/{id}/natural):
own route, never changes the decision, owner-checked; a built structure with a mark is kept by
a rebuild (touched); the export carries it (natural_product)."""

import csv
import io
import json

from sqlalchemy import select

from marcus.core.built import touched
from marcus.core.models import Curation, NaturalMark
from tests.api.conftest import make_client, new_owner, seed_paper


async def _put(app, token, seg, natural):
    async with make_client(app, token) as c:
        return await c.put(f"/api/v2/segments/{seg}/natural", json={"natural": natural})


async def _mark(db, seg):
    return await db.scalar(
        select(NaturalMark.natural)
        .where(NaturalMark.segment_id == seg)
        .execution_options(populate_existing=True)
    )


async def test_put_sets_changes_and_clears_the_mark(app, async_db_session):
    db = async_db_session
    alice, token = await new_owner(db)
    seeded = await seed_paper(db, alice)
    seg = seeded.segment_ids[0]
    r = await _put(app, token, seg, False)
    assert r.status_code == 200 and r.json() == {"natural": False}
    assert await _mark(db, seg) is False
    resp = await _put(app, token, seg, True)
    assert resp.json() == {"natural": True}
    assert await _mark(db, seg) is True
    resp = await _put(app, token, seg, None)
    assert resp.json() == {"natural": None}
    assert await _mark(db, seg) is None


async def test_the_mark_leaves_the_decision_alone(app, async_db_session):
    db = async_db_session
    alice, token = await new_owner(db)
    seeded = await seed_paper(db, alice)
    seg = seeded.segment_ids[0]
    async with make_client(app, token) as c:
        await c.put(f"/api/v2/segments/{seg}/curation?decision=true", json={"status": "accepted"})
    await _put(app, token, seg, False)
    status = await db.scalar(
        select(Curation.status)
        .where(Curation.segment_id == seg)
        .execution_options(populate_existing=True)
    )
    assert status == "accepted"


async def test_another_owners_segment_is_404(app, async_db_session):
    db = async_db_session
    alice, _ = await new_owner(db)
    _, mallory = await new_owner(db)
    seeded = await seed_paper(db, alice)
    resp = await _put(app, mallory, seeded.segment_ids[0], True)
    assert resp.status_code == 404
    assert await _mark(db, seeded.segment_ids[0]) is None


async def test_bad_body_is_422(app, async_db_session):
    db = async_db_session
    alice, token = await new_owner(db)
    seeded = await seed_paper(db, alice)
    async with make_client(app, token) as c:
        r = await c.put(
            f"/api/v2/segments/{seeded.segment_ids[0]}/natural", json={"natural": "yes"}
        )
    assert r.status_code == 422


def test_a_mark_is_touched():
    assert touched(None, False, marked=True)
    assert not touched(None, False)


async def test_export_carries_the_mark(app, async_db_session):
    db = async_db_session
    alice, token = await new_owner(db)
    seeded = await seed_paper(db, alice)
    s0, s1 = seeded.segment_ids
    await _put(app, token, s0, False)
    async with make_client(app, token) as c:
        r = await c.get(f"/api/v2/papers/{seeded.paper_id}/export?format=json")
        segs = {x["segment_id"]: x for x in json.loads(r.content)["segments"]}
        assert segs[str(s0)]["natural_product"] is False
        assert segs[str(s1)]["natural_product"] is None
        r = await c.get(f"/api/v2/papers/{seeded.paper_id}/export?format=csv")
    rows = list(csv.reader(io.StringIO(r.text)))
    assert rows[0][-1] == "natural_product"
    assert {row[0]: row[-1] for row in rows[1:]} == {str(s0): "false", str(s1): ""}
