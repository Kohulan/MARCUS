"""GET /papers/{id}: each structure's fixed [nn] number (marcus.core.numbers). Given in the
review's order once the pages are read; a Build gives its structures the next numbers and never
moves another card's (curator test 2026-11-30: the 22b scaffold went from [52] to [54])."""

import pytest
from sqlalchemy import update

from marcus.core.enums import StepStatus
from marcus.core.models import Step
from tests.api.conftest import make_client, new_owner, seed_paper
from tests.api.test_build_route import scaffold_with_rows
from tests.api.test_rgroups import enabled  # noqa: F401


async def _numbers(app, token, paper_id) -> dict[str, int | None]:
    async with make_client(app, token) as c:
        paper = (await c.get(f"/api/v2/papers/{paper_id}")).json()
    return {s["id"]: s["number"] for s in paper["segments"]}


async def test_numbers_are_given_in_page_order_and_kept(app, async_db_session):
    db = async_db_session
    alice, token = await new_owner(db)
    seeded = await seed_paper(db, alice)
    first, second = seeded.segment_ids
    assert await _numbers(app, token, seeded.paper_id) == {str(first): 1, str(second): 2}
    assert await _numbers(app, token, seeded.paper_id) == {str(first): 1, str(second): 2}


async def test_no_numbers_while_a_page_is_read(app, async_db_session):
    db = async_db_session
    alice, token = await new_owner(db)
    seeded = await seed_paper(db, alice)
    await db.execute(
        update(Step)
        .where(Step.paper_id == seeded.paper_id, Step.kind == "segment_page")
        .values(status=StepStatus.RUNNING.value)
    )
    await db.commit()
    assert set((await _numbers(app, token, seeded.paper_id)).values()) == {None}


@pytest.mark.usefixtures("enabled")
async def test_a_build_gives_its_structures_the_next_numbers_and_moves_none(app, async_db_session):
    db = async_db_session
    token, paper_id, scaffold, plain = await scaffold_with_rows(app, db)
    before = await _numbers(app, token, paper_id)
    assert sorted(before.values()) == [1, 2]
    async with make_client(app, token) as c:
        assert (await c.post(f"/api/v2/segments/{scaffold}/build")).status_code == 200
    after = await _numbers(app, token, paper_id)
    assert {sid: after[sid] for sid in before} == before  # nobody moved
    assert sorted(n for sid, n in after.items() if sid not in before) == [3, 4]


async def test_a_segment_deleted_while_a_read_numbers_the_paper_gets_none(app, async_db_session):
    """Live test 2026-12-01: a read gave numbers to the segments it had loaded while a drawn box
    was deleted meanwhile (Delete box): the insert broke the segment_numbers foreign key (500).
    Under the paper lock only segments that still exist are numbered."""
    import uuid

    from marcus.core.numbers import give_numbers

    db = async_db_session
    alice, _ = await new_owner(db)
    seeded = await seed_paper(db, alice)
    gone = uuid.uuid4()  # loaded by the read, deleted before it numbered them
    have = await give_numbers(
        db, seeded.paper_id, [seeded.segment_ids[0], gone, seeded.segment_ids[1]]
    )
    assert gone not in have
    assert [have[s] for s in seeded.segment_ids] == [1, 2]
