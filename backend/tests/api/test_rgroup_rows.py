"""Curator test 2026-11-30: a scaffold's R-group rows as the curator edits them
(GET|PUT|DELETE /segments/{id}/rgroup-rows); Build uses them before the extracted rows."""

import pytest

from tests.api.conftest import make_client, new_owner
from tests.api.test_build_route import ROWS, built_keys, key, scaffold_with_rows
from tests.api.test_rgroups import enabled, seed_scaffold  # noqa: F401

EDITED = [
    {"compound": "3a", "groups": {"R1": "OH"}},
    {"compound": "3d", "groups": {"R1": "Cl"}},
]


async def _rows(c, seg):
    r = await c.get(f"/api/v2/segments/{seg}/rgroup-rows")
    assert r.status_code == 200, r.text
    return r.json()


@pytest.mark.usefixtures("enabled")
async def test_put_then_get_gives_the_edited_rows(app, async_db_session):
    token, _, seg, _ = await scaffold_with_rows(app, async_db_session)
    async with make_client(app, token) as c:
        assert await _rows(c, seg) == {"rows": ROWS, "edited": False}  # the extracted rows
        r = await c.put(f"/api/v2/segments/{seg}/rgroup-rows", json={"rows": EDITED})
        assert r.status_code == 200, r.text
        assert r.json() == {"rows": EDITED, "edited": True}
        assert await _rows(c, seg) == {"rows": EDITED, "edited": True}
        resp = await c.delete(f"/api/v2/segments/{seg}/rgroup-rows")
        assert resp.status_code == 204
        assert await _rows(c, seg) == {"rows": ROWS, "edited": False}


async def test_no_rows_anywhere_is_an_empty_table(app, async_db_session):
    alice, token = await new_owner(async_db_session)
    _, _, _, seg = await seed_scaffold(async_db_session, alice)
    async with make_client(app, token) as c:
        assert await _rows(c, seg) == {"rows": [], "edited": False}


async def test_a_label_no_reading_has_is_fine_a_bad_row_is_422(app, async_db_session):
    alice, token = await new_owner(async_db_session)
    _, _, _, seg = await seed_scaffold(async_db_session, alice)
    url = f"/api/v2/segments/{seg}/rgroup-rows"
    async with make_client(app, token) as c:
        # R7 is in no reading (a caption label): the label rule is enough
        ok = await c.put(url, json={"rows": [{"compound": "1", "groups": {"R1": "H", "R7": "Me"}}]})
        assert ok.status_code == 200, ok.text
        bad = [
            [{"compound": "1", "groups": {"R1": "H"}}, {"compound": "1", "groups": {"R1": "Me"}}],
            [{"compound": " ", "groups": {"R1": "H"}}],
            [{"compound": "1", "groups": {"not a label": "H"}}],
            [{"compound": "1", "groups": {"R1": "x" * 201}}],
            [{"compound": str(i), "groups": {"R1": "H"}} for i in range(201)],
        ]
        for rows in bad:
            resp = await c.put(url, json={"rows": rows})
            assert resp.status_code == 422, rows


async def test_another_owners_rows_are_404(app, async_db_session):
    alice, _ = await new_owner(async_db_session)
    _, mallory = await new_owner(async_db_session)
    _, _, _, seg = await seed_scaffold(async_db_session, alice)
    async with make_client(app, mallory) as c:
        assert (await c.get(f"/api/v2/segments/{seg}/rgroup-rows")).status_code == 404
        resp = await c.put(f"/api/v2/segments/{seg}/rgroup-rows", json={"rows": EDITED})
        assert resp.status_code == 404


@pytest.mark.usefixtures("enabled")
async def test_build_uses_the_edited_rows(app, async_db_session):
    token, _, seg, _ = await scaffold_with_rows(app, async_db_session)
    async with make_client(app, token) as c:
        await c.put(f"/api/v2/segments/{seg}/rgroup-rows", json={"rows": EDITED})
        r = await c.post(f"/api/v2/segments/{seg}/build")
    assert r.status_code == 200, r.text
    assert await built_keys(async_db_session, seg) == {key("Oc1ccc(O)cc1"), key("Oc1ccc(Cl)cc1")}


async def test_build_with_edited_rows_and_no_reading_of_them(app, async_db_session):
    alice, token = await new_owner(async_db_session)
    _, _, _, seg = await seed_scaffold(async_db_session, alice)
    async with make_client(app, token) as c:
        await c.put(f"/api/v2/segments/{seg}/rgroup-rows", json={"rows": EDITED[:1]})
        r = await c.post(f"/api/v2/segments/{seg}/build")
    assert r.status_code == 200, r.text
    assert await built_keys(async_db_session, seg) == {key("Oc1ccc(O)cc1")}


@pytest.mark.usefixtures("enabled")
async def test_an_empty_edited_table_builds_nothing(app, async_db_session):
    """Every row deleted by the curator is their answer: Build has no rows (not the reading's)."""
    token, _, seg, _ = await scaffold_with_rows(app, async_db_session)
    async with make_client(app, token) as c:
        resp = await c.put(f"/api/v2/segments/{seg}/rgroup-rows", json={"rows": []})
        assert resp.status_code == 200
        r = await c.post(f"/api/v2/segments/{seg}/build")
    assert r.status_code == 409 and r.json() == {"detail": "no_rows"}
