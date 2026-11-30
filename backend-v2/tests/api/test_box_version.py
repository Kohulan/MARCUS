"""A save from a card that showed an old box (a second tab, before a redraw) is refused: the
client sends the box the card showed (`?box=x0,y0,x1,y1`, or `box` per bulk item) and the server
answers 409 "box_changed" when the segment's box is another now. Without it, as before."""

import pytest
from sqlalchemy import select

from marcus.core.models import Curation, NaturalMark
from tests.api.conftest import make_client
from tests.api.test_boxes import _page, _redraw, _seeded
from tests.api.test_build_route import scaffold_with_rows
from tests.api.test_rgroups import enabled  # noqa: F401

NEW = [100, 100, 300, 300]


def _box(bbox):
    return ",".join(str(v) for v in bbox)


async def _redrawn(app, db):
    token, seeded = await _seeded(db)
    seg = seeded.segment_ids[0]
    old = [0, 0, 10, 10]  # the seeded box (tests.api.conftest.SEGS)
    resp = await _redraw(app, token, seg, NEW)
    assert resp.status_code == 200
    return token, seeded, seg, old


async def test_a_decision_on_the_old_box_is_409(app, async_db_session):
    token, _, seg, old = await _redrawn(app, async_db_session)
    async with make_client(app, token) as c:
        r = await c.put(
            f"/api/v2/segments/{seg}/curation?decision=true&box={_box(old)}",
            json={"status": "accepted", "smiles": "c1ccccc1"},
        )
        assert r.status_code == 409 and r.json() == {"detail": "box_changed"}
        status = await async_db_session.scalar(
            select(Curation.status)
            .where(Curation.segment_id == seg)
            .execution_options(populate_existing=True)
        )
        assert status == "unchecked"
        ok = await c.put(
            f"/api/v2/segments/{seg}/curation?decision=true&box={_box(NEW)}",
            json={"status": "rejected"},
        )
        assert ok.status_code == 200
        plain = await c.put(f"/api/v2/segments/{seg}/curation", json={"status": "unchecked"})
        assert plain.status_code == 200  # no box: as before


async def test_a_bad_box_parameter_is_422(app, async_db_session):
    token, seeded = await _seeded(async_db_session)
    async with make_client(app, token) as c:
        r = await c.put(
            f"/api/v2/segments/{seeded.segment_ids[0]}/curation?box=1,2,3",
            json={"status": "unchecked"},
        )
    assert r.status_code == 422


async def test_a_bulk_item_on_the_old_box_is_409(app, async_db_session):
    token, seeded, seg, old = await _redrawn(app, async_db_session)
    async with make_client(app, token) as c:
        r = await c.put(
            f"/api/v2/papers/{seeded.paper_id}/curation",
            json={"items": [{"segment_id": str(seg), "status": "accepted", "box": old}]},
        )
    assert r.status_code == 409 and r.json() == {"detail": "box_changed"}


async def test_the_mark_and_the_rows_on_the_old_box_are_409(app, async_db_session):
    token, _, seg, old = await _redrawn(app, async_db_session)
    async with make_client(app, token) as c:
        r = await c.put(f"/api/v2/segments/{seg}/natural?box={_box(old)}", json={"natural": False})
        assert r.status_code == 409
        rows = [{"compound": "1", "groups": {"R1": "H"}}]
        r = await c.put(f"/api/v2/segments/{seg}/rgroup-rows?box={_box(old)}", json={"rows": rows})
        assert r.status_code == 409
        r = await c.delete(f"/api/v2/segments/{seg}/rgroup-rows?box={_box(old)}")
        assert r.status_code == 409
        r = await c.put(f"/api/v2/segments/{seg}/natural?box={_box(NEW)}", json={"natural": False})
        assert r.status_code == 200
    mark = await async_db_session.scalar(
        select(NaturalMark.natural).where(NaturalMark.segment_id == seg)
    )
    assert mark is False


async def test_a_second_redraw_from_the_old_box_is_409(app, async_db_session):
    token, _, seg, old = await _redrawn(app, async_db_session)
    async with make_client(app, token) as c:
        r = await c.put(
            f"/api/v2/segments/{seg}/bbox?box={_box(old)}", json={"bbox": [400, 400, 600, 600]}
        )
    assert r.status_code == 409 and r.json() == {"detail": "box_changed"}


@pytest.mark.usefixtures("enabled")
async def test_build_on_the_old_box_is_409(app, async_db_session):
    """Build from a card that showed a box redrawn since is refused, as every other save."""
    db = async_db_session
    token, paper_id, seg, _ = await scaffold_with_rows(app, db)
    _page(paper_id)
    async with make_client(app, token) as c:
        old = await c.get(f"/api/v2/papers/{paper_id}/segments")
        box = next(s["bbox"] for s in old.json()["segments"] if s["id"] == str(seg))
        resp = await c.put(f"/api/v2/segments/{seg}/bbox", json={"bbox": NEW})
        assert resp.status_code == 200
        r = await c.post(f"/api/v2/segments/{seg}/build?box={_box(box)}")
    assert r.status_code == 409 and r.json() == {"detail": "box_changed"}


async def test_a_refused_redraw_writes_no_crop(app, async_db_session):
    """The rules are checked before the crop is cut: a refused redraw leaves the crop store as
    it was."""
    from marcus.core import storage

    token, seeded = await _seeded(async_db_session)
    seg = seeded.segment_ids[0]
    async with make_client(app, token) as c:
        await c.put(f"/api/v2/segments/{seg}/curation?decision=true", json={"status": "accepted"})
        crops = storage.segment_crop_path(seeded.paper_id, "0" * 64).parent
        before = set(crops.glob("*")) if crops.exists() else set()
        r = await c.put(f"/api/v2/segments/{seg}/bbox", json={"bbox": [400, 400, 700, 700]})
    assert r.status_code == 409 and r.json() == {"detail": "decided"}
    after = set(crops.glob("*")) if crops.exists() else set()
    assert after == before


async def test_an_invalid_structure_is_refused_before_the_paper_lock(app, async_db_session):
    """put_curation checks the structure in the chem process before it locks the paper (no lock
    held across a chem trip)."""
    from sqlalchemy import event

    token, seeded = await _seeded(async_db_session)
    seen: list[str] = []
    engine = async_db_session.bind.sync_engine

    def spy(conn, cursor, statement, params, context, executemany):
        seen.append(statement)

    event.listen(engine, "before_cursor_execute", spy)
    try:
        async with make_client(app, token) as c:
            r = await c.put(
                f"/api/v2/segments/{seeded.segment_ids[0]}/curation",
                json={"status": "accepted", "smiles": "C1CC(("},
            )
        assert r.status_code == 422
    finally:
        event.remove(engine, "before_cursor_execute", spy)
    assert not any("FROM papers" in q and "FOR UPDATE" in q for q in seen)
