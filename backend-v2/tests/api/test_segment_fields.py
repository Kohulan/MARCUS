"""Curator test 2026-11-30: the fields a segment carries for the duplicate warning and the COCONUT
check (inchikey of the structure shown), for a drawn box (drawn) and for the curator's mark
(natural: own, else a repeat's main structure's, else a built structure's scaffold's)."""

import uuid

from marcus.api.read import natural_shown
from marcus.core.models import DrawnSegment, NaturalMark
from tests.api.conftest import make_client, new_owner, seed_paper

ETHANOL = "LFQSCWFLJHTTHZ-UHFFFAOYSA-N"
BENZENE = "UHOVQNZJYSORNB-UHFFFAOYSA-N"


async def _segments(app, token, paper_id):
    async with make_client(app, token) as c:
        r = await c.get(f"/api/v2/papers/{paper_id}/segments")
    assert r.status_code == 200
    return {s["id"]: s for s in r.json()["segments"]}


async def test_inchikey_is_the_shown_structures(app, async_db_session):
    db = async_db_session
    alice, token = await new_owner(db)
    seeded = await seed_paper(db, alice)
    s0, s1 = (str(s) for s in seeded.segment_ids)
    segs = await _segments(app, token, seeded.paper_id)
    assert segs[s0]["inchikey"] == ETHANOL  # the shown prediction's ("CCO")
    async with make_client(app, token) as c:
        r = await c.put(
            f"/api/v2/segments/{s0}/curation", json={"status": "unchecked", "smiles": "c1ccccc1"}
        )
    assert r.status_code == 200
    segs = await _segments(app, token, seeded.paper_id)
    assert segs[s0]["inchikey"] == BENZENE  # the curated structure's
    assert segs[s1]["inchikey"] == ETHANOL


async def test_no_inchikey_without_a_structure(app, async_db_session):
    db = async_db_session
    alice, token = await new_owner(db)
    seeded = await seed_paper(db, alice, ocsr=False)
    segs = await _segments(app, token, seeded.paper_id)
    assert all(s["inchikey"] is None for s in segs.values())


async def test_drawn_and_natural(app, async_db_session):
    db = async_db_session
    alice, token = await new_owner(db)
    seeded = await seed_paper(db, alice)
    s0, s1 = seeded.segment_ids
    db.add_all([DrawnSegment(segment_id=s1), NaturalMark(segment_id=s0, natural=False)])
    await db.commit()
    segs = await _segments(app, token, seeded.paper_id)
    assert (segs[str(s0)]["drawn"], segs[str(s0)]["natural"]) == (False, False)
    assert (segs[str(s1)]["drawn"], segs[str(s1)]["natural"]) == (True, None)


def test_natural_shown_own_then_main_then_scaffold():
    a, b, c, d = (uuid.uuid4() for _ in range(4))
    marks = {a: True, c: False}
    assert natural_shown(a, marks, None, None) is True
    assert natural_shown(b, marks, a, None) is True  # a repeat: its main structure's
    assert natural_shown(b, marks, None, c) is False  # built: its scaffold's
    assert natural_shown(c, marks, a, None) is False  # its own wins
    assert natural_shown(d, marks, None, None) is None


async def test_an_uncurated_card_takes_its_predictions_stored_key(
    app, async_db_session, monkeypatch
):
    """The shown prediction's stored InChIKey is used as it is: no chem trip for it (only curated
    structures, and old predictions without a key, are computed)."""
    from sqlalchemy import update

    from marcus.api import read
    from marcus.core.models import Prediction

    db = async_db_session
    alice, token = await new_owner(db)
    seeded = await seed_paper(db, alice)
    await db.execute(
        update(Prediction)
        .where(Prediction.segment_id.in_(seeded.segment_ids))
        .values(inchikey="STORED-KEY-N")
    )
    await db.commit()
    asked: list[int] = []
    real = read.CHEM.run

    async def counting(fn, *args):
        if fn is read.inchikeys:
            asked.append(len(args[0]))
        return await real(fn, *args)

    monkeypatch.setattr(read, "_KEYS", read.OrderedDict())
    monkeypatch.setattr(read.CHEM, "run", counting)
    segs = await _segments(app, token, seeded.paper_id)
    assert {s["inchikey"] for s in segs.values()} == {"STORED-KEY-N"}
    assert asked == []
