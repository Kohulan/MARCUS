"""A save from a card that showed an old box (a second tab, before a redraw) is refused: the
client sends the box the card showed (`?box=x0,y0,x1,y1`, or `box` per bulk item) and the server
answers 409 "box_changed" when the segment's box is another now. Without it, as before."""

from sqlalchemy import select

from marcus.core.models import Curation, NaturalMark
from tests.api.conftest import make_client
from tests.api.test_boxes import _redraw, _seeded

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
