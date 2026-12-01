"""Curator test 2026-11-30: draw a new box on a page, redraw a box, delete a drawn box
(marcus.core.boxes, marcus.api.routes.boxes). A drawn box is a structure like any other: its crop
is cut from the 300 DPI page, the engines read it. A redraw keeps the segment (id, [nn] number)
and drops everything read from the old crop; late results of the old reads are dropped."""

import io
import uuid

from PIL import Image
from sqlalchemy import event, select

from marcus.core import storage
from marcus.core.models import (
    BuiltSegment,
    CuratedRgroupRows,
    Curation,
    DrawingFlag,
    DrawnSegment,
    NaturalMark,
    Paper,
    Prediction,
    SegCache,
    Segment,
    Step,
)
from marcus.core.pipeline import _store_seg_cache, complete_step
from tests.api.conftest import finish, make_client, new_owner, ocsr_result, seed_paper, steps_of
from tests.api.test_pick_routes import asked_paper

W, H = 1000, 1400  # the test page, in "300 DPI" pixels


def _page(paper_id, page=0):
    """A real page image (the seeded one is a stub): white, a black square at 100..300."""
    img = Image.new("RGB", (W, H), "white")
    for x in range(100, 300):
        for y in range(100, 300, 50):
            img.putpixel((x, y), (0, 0, 0))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    path = storage.page_image_path(paper_id, page)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(buf.getvalue())


async def _seeded(db, ocsr=True):
    alice, token = await new_owner(db)
    seeded = await seed_paper(db, alice, ocsr=ocsr)
    _page(seeded.paper_id)
    return token, seeded


async def _add(app, token, paper_id, bbox, page=0):
    async with make_client(app, token) as c:
        return await c.post(f"/api/v2/papers/{paper_id}/pages/{page}/segments", json={"bbox": bbox})


async def _redraw(app, token, seg, bbox):
    async with make_client(app, token) as c:
        return await c.put(f"/api/v2/segments/{seg}/bbox", json={"bbox": bbox})


async def _delete(app, token, seg):
    async with make_client(app, token) as c:
        return await c.delete(f"/api/v2/segments/{seg}")


def _fresh(q):
    return q.execution_options(populate_existing=True)


async def _steps(db, seg, status=None):
    q = select(Step).where(Step.segment_id == seg)
    if status:
        q = q.where(Step.status == status)
    return list(await db.scalars(_fresh(q)))


# --- new box ---------------------------------------------------------------------------------


async def test_new_box_is_a_structure_the_engines_read(app, async_db_session):
    db = async_db_session
    token, seeded = await _seeded(db)
    r = await _add(app, token, seeded.paper_id, [100, 100, 300, 300])
    assert r.status_code == 201, r.text
    body = r.json()
    assert (body["page"], body["idx"], body["bbox"]) == (0, 900, [100, 100, 300, 300])
    seg = uuid.UUID(body["id"])
    row = await db.scalar(_fresh(select(Segment).where(Segment.id == seg)))
    crop = storage.segment_crop_path(seeded.paper_id, row.image_sha256)
    with Image.open(crop) as img:
        size = img.size
    assert size == (200, 200)
    drawn = await db.get(DrawnSegment, seg)
    assert drawn is not None
    cur = await db.scalar(_fresh(select(Curation).where(Curation.segment_id == seg)))
    assert cur.status == "unchecked"
    assert {st.kind for st in await _steps(db, seg, "pending")} == {"ocsr"}
    async with make_client(app, token) as c:
        segs = (await c.get(f"/api/v2/papers/{seeded.paper_id}/segments")).json()["segments"]
    assert [s["drawn"] for s in segs if s["id"] == str(seg)] == [True]


async def test_the_next_new_box_takes_the_next_free_index(app, async_db_session):
    db = async_db_session
    token, seeded = await _seeded(db)
    a = (await _add(app, token, seeded.paper_id, [100, 100, 300, 300])).json()
    b = (await _add(app, token, seeded.paper_id, [400, 400, 600, 600])).json()
    assert (a["idx"], b["idx"]) == (900, 901)


async def test_new_box_on_a_page_not_segmented_is_409(app, async_db_session):
    db = async_db_session
    alice, token = await new_owner(db)
    pid = await asked_paper(db, alice)  # ask mode: pages rendered, nothing segmented
    _page(pid)
    r = await _add(app, token, pid, [100, 100, 300, 300])
    assert r.status_code == 409 and r.json() == {"detail": "not_segmented"}


async def test_new_box_must_fit_the_page_and_be_large_enough(app, async_db_session):
    db = async_db_session
    token, seeded = await _seeded(db)
    for bbox in ([0, 0, 10, 10], [900, 900, 1100, 1000], [-1, 0, 100, 100], [300, 300, 100, 100]):
        r = await _add(app, token, seeded.paper_id, bbox)
        assert r.status_code == 422, bbox
    r = await _add(app, token, seeded.paper_id, [1, 2, 3])
    assert r.status_code == 422


async def test_at_most_100_drawn_boxes_on_a_page(app, async_db_session):
    db = async_db_session
    token, seeded = await _seeded(db)
    db.add_all(
        Segment(paper_id=seeded.paper_id, page=0, idx=i, bbox=[0, 0, 20, 20], image_sha256="2" * 64)
        for i in range(900, 1000)
    )
    await db.commit()
    r = await _add(app, token, seeded.paper_id, [100, 100, 300, 300])
    assert r.status_code == 409 and r.json() == {"detail": "too_many"}


async def test_another_owners_paper_is_404(app, async_db_session):
    db = async_db_session
    _, seeded = await _seeded(db)
    _, mallory = await new_owner(db)
    resp = await _add(app, mallory, seeded.paper_id, [100, 100, 300, 300])
    assert resp.status_code == 404
    seg = seeded.segment_ids[0]
    resp = await _redraw(app, mallory, seg, [100, 100, 300, 300])
    assert resp.status_code == 404
    resp = await _delete(app, mallory, seg)
    assert resp.status_code == 404


# --- redraw ----------------------------------------------------------------------------------


async def test_redraw_keeps_the_segment_and_drops_what_the_old_crop_gave(app, async_db_session):
    db = async_db_session
    token, seeded = await _seeded(db)
    seg = seeded.segment_ids[0]
    async with make_client(app, token) as c:
        r = await c.put(
            f"/api/v2/segments/{seg}/curation",
            json={"status": "unchecked", "smiles": "c1ccccc1", "note": "n"},
        )
        assert r.status_code == 200
    db.add_all(
        [
            NaturalMark(segment_id=seg, natural=False),
            DrawingFlag(segment_id=seg),
            CuratedRgroupRows(segment_id=seg, rows=[{"compound": "1", "groups": {"R1": "H"}}]),
        ]
    )
    await db.commit()
    before = await db.scalar(_fresh(select(Segment).where(Segment.id == seg)))
    old_sha = before.image_sha256
    r = await _redraw(app, token, seg, [100, 100, 300, 300])
    assert r.status_code == 200, r.text
    assert r.json()["id"] == str(seg) and r.json()["bbox"] == [100, 100, 300, 300]
    after = await db.scalar(_fresh(select(Segment).where(Segment.id == seg)))
    assert after.image_sha256 != old_sha and (after.page, after.idx) == (before.page, before.idx)
    assert list(await db.scalars(select(Prediction).where(Prediction.segment_id == seg))) == []
    assert await db.scalar(_fresh(select(DrawingFlag).where(DrawingFlag.segment_id == seg))) is None
    assert (
        await db.scalar(
            _fresh(select(CuratedRgroupRows).where(CuratedRgroupRows.segment_id == seg))
        )
        is None
    )
    assert (
        await db.scalar(_fresh(select(DrawnSegment).where(DrawnSegment.segment_id == seg)))
        is not None
    )
    cur = await db.scalar(_fresh(select(Curation).where(Curation.segment_id == seg)))
    assert (cur.status, cur.smiles, cur.molfile, cur.note) == ("unchecked", None, None, "n")
    mark = await db.scalar(_fresh(select(NaturalMark.natural).where(NaturalMark.segment_id == seg)))
    assert mark is False
    assert {st.kind for st in await _steps(db, seg, "pending")} == {"ocsr"}
    # the old crop file stays (built children and caches share crops by sha)
    assert storage.segment_crop_path(seeded.paper_id, after.image_sha256).is_file()


async def test_redraw_cancels_the_old_reads_and_drops_their_late_results(app, async_db_session):
    db = async_db_session
    token, seeded = await _seeded(db, ocsr=False)  # its OCSR steps still pending
    seg = seeded.segment_ids[0]
    old = [st.id for st in await _steps(db, seg, "pending")]
    assert old
    resp = await _redraw(app, token, seg, [100, 100, 300, 300])
    assert resp.status_code == 200
    for sid in old:
        st = await db.scalar(_fresh(select(Step).where(Step.id == sid)))
        assert st.status == "cancelled"
    # a worker that still answers for an old step: its result is dropped
    await db.run_sync(lambda s: complete_step(s, old[0], ocsr_result("CCCC")))
    await db.commit()
    preds = list(await db.scalars(_fresh(select(Prediction).where(Prediction.segment_id == seg))))
    assert preds == []


async def test_redraw_of_a_decided_structure_is_409(app, async_db_session):
    db = async_db_session
    token, seeded = await _seeded(db)
    seg = seeded.segment_ids[0]
    async with make_client(app, token) as c:
        await c.put(f"/api/v2/segments/{seg}/curation?decision=true", json={"status": "accepted"})
    r = await _redraw(app, token, seg, [100, 100, 300, 300])
    assert r.status_code == 409 and r.json() == {"detail": "decided"}


async def test_redraw_of_a_built_structure_is_409(app, async_db_session):
    db = async_db_session
    token, seeded = await _seeded(db)
    scaffold = seeded.segment_ids[0]
    child = Segment(
        paper_id=seeded.paper_id, page=0, idx=10_001, bbox=[0, 0, 10, 10], image_sha256="0" * 64
    )
    db.add(child)
    await db.flush()
    db.add(
        BuiltSegment(
            segment_id=child.id, scaffold_segment_id=scaffold, row_key="1a", input_hash="h"
        )
    )
    db.add(Curation(segment_id=child.id, status="accepted"))
    await db.commit()
    r = await _redraw(app, token, child.id, [100, 100, 300, 300])
    assert r.status_code == 409 and r.json() == {"detail": "built"}
    # the scaffold: its built child was decided on (touched)
    r = await _redraw(app, token, scaffold, [100, 100, 300, 300])
    assert r.status_code == 409 and r.json() == {"detail": "built_touched"}


async def test_redraw_drops_untouched_built_children(app, async_db_session):
    db = async_db_session
    token, seeded = await _seeded(db)
    scaffold = seeded.segment_ids[0]
    child = Segment(
        paper_id=seeded.paper_id, page=0, idx=10_001, bbox=[0, 0, 10, 10], image_sha256="0" * 64
    )
    db.add(child)
    await db.flush()
    db.add(
        BuiltSegment(
            segment_id=child.id, scaffold_segment_id=scaffold, row_key="1a", input_hash="h"
        )
    )
    db.add(Curation(segment_id=child.id, status="unchecked"))
    child_id = child.id
    await db.commit()
    resp = await _redraw(app, token, scaffold, [100, 100, 300, 300])
    assert resp.status_code == 200
    assert await db.scalar(_fresh(select(Segment).where(Segment.id == child_id))) is None


async def test_redraw_of_a_pick_candidate_is_409(app, async_db_session):
    db = async_db_session
    alice, token = await new_owner(db)
    pid = await asked_paper(db, alice)
    async with make_client(app, token) as c:
        resp = await c.put(f"/api/v2/papers/{pid}/mode", json={"mode": "pick"})
        assert resp.status_code == 200
        resp = await c.post(f"/api/v2/papers/{pid}/pages/0/segment")
        assert resp.status_code == 202
    from tests.api.test_pick_routes import finish_segmenting

    await finish_segmenting(db, pid)
    _page(pid)
    seg = await db.scalar(select(Segment.id).where(Segment.paper_id == pid).limit(1))
    r = await _redraw(app, token, seg, [100, 100, 300, 300])
    assert r.status_code == 409 and r.json() == {"detail": "candidate"}


# --- delete ----------------------------------------------------------------------------------


async def test_a_drawn_box_can_be_deleted_a_found_one_not(app, async_db_session):
    db = async_db_session
    token, seeded = await _seeded(db)
    seg = uuid.UUID((await _add(app, token, seeded.paper_id, [100, 100, 300, 300])).json()["id"])
    resp = await _delete(app, token, seg)
    assert resp.status_code == 204
    assert await db.scalar(_fresh(select(Segment).where(Segment.id == seg))) is None
    r = await _delete(app, token, seeded.segment_ids[0])
    assert r.status_code == 409 and r.json() == {"detail": "not_drawn"}


async def test_a_decided_drawn_box_is_not_deleted(app, async_db_session):
    db = async_db_session
    token, seeded = await _seeded(db)
    seg = (await _add(app, token, seeded.paper_id, [100, 100, 300, 300])).json()["id"]
    async with make_client(app, token) as c:
        await c.put(f"/api/v2/segments/{seg}/curation?decision=true", json={"status": "rejected"})
    r = await _delete(app, token, seg)
    assert r.status_code == 409 and r.json() == {"detail": "decided"}


# --- the segmentation cache and the paper lock ------------------------------------------------


async def test_drawn_boxes_stay_out_of_the_segmentation_cache(app, async_db_session):
    db = async_db_session
    token, seeded = await _seeded(db)
    resp = await _add(app, token, seeded.paper_id, [100, 100, 300, 300])
    assert resp.status_code == 201

    def store(s):
        s.query(SegCache).filter(SegCache.paper_id == seeded.paper_id).delete()
        _store_seg_cache(s, s.get(Paper, seeded.paper_id), "segv-test")
        return s.query(SegCache).filter(SegCache.paper_id == seeded.paper_id).one().payload

    payload = await db.run_sync(store)
    assert [g["idx"] for g in payload["segments"]] == [0, 1]


async def test_a_curation_save_locks_the_paper_first(app, async_db_session):
    """A redraw locks the paper; an accept takes the same lock, so it never lands in the middle
    of a redraw (Review Focus 2)."""
    db = async_db_session
    token, seeded = await _seeded(db)
    seen: list[str] = []
    engine = db.bind.sync_engine if hasattr(db.bind, "sync_engine") else db.get_bind()

    def spy(conn, cursor, statement, params, context, executemany):
        seen.append(statement)

    event.listen(engine, "before_cursor_execute", spy)
    try:
        async with make_client(app, token) as c:
            r = await c.put(
                f"/api/v2/segments/{seeded.segment_ids[0]}/curation?decision=true",
                json={"status": "accepted"},
            )
        assert r.status_code == 200
    finally:
        event.remove(engine, "before_cursor_execute", spy)
    assert any("FROM papers" in q and "FOR UPDATE" in q and "segments" not in q for q in seen)


async def test_deleting_a_drawn_box_while_it_is_read_settles_the_paper(app, async_db_session):
    """Final review: a box drawn on a done paper reopens it; deleted before its reads finish,
    the paper must close again (else it stays busy and counts as an active upload)."""
    db = async_db_session
    token, seeded = await _seeded(db)

    def finish_text(s):
        for kind in ("docling", "doi"):
            (step,) = steps_of(s, seeded.paper_id, kind)
            finish(s, step, {"text_path": "text.json"} if kind == "docling" else {"doi": None})

    await db.run_sync(finish_text)
    await db.commit()
    status = await db.scalar(_fresh(select(Paper.status).where(Paper.id == seeded.paper_id)))
    assert status == "done"
    seg = (await _add(app, token, seeded.paper_id, [100, 100, 300, 300])).json()["id"]
    status = await db.scalar(_fresh(select(Paper.status).where(Paper.id == seeded.paper_id)))
    assert status == "processing"
    resp = await _delete(app, token, seg)
    assert resp.status_code == 204
    status = await db.scalar(_fresh(select(Paper.status).where(Paper.id == seeded.paper_id)))
    assert status == "done"


async def test_a_bulk_curation_locks_the_paper_first(app, async_db_session):
    """Final review: the bulk route takes the paper lock a redraw takes, as the single one does."""
    db = async_db_session
    token, seeded = await _seeded(db)
    seen: list[str] = []
    engine = db.bind.sync_engine if hasattr(db.bind, "sync_engine") else db.get_bind()

    def spy(conn, cursor, statement, params, context, executemany):
        seen.append(statement)

    event.listen(engine, "before_cursor_execute", spy)
    try:
        async with make_client(app, token) as c:
            r = await c.put(
                f"/api/v2/papers/{seeded.paper_id}/curation",
                json={"items": [{"segment_id": str(seeded.segment_ids[0]), "status": "accepted"}]},
            )
        assert r.status_code == 200, r.text
    finally:
        event.remove(engine, "before_cursor_execute", spy)
    assert any("FROM papers" in q and "FOR UPDATE" in q and "segments" not in q for q in seen)


# --- follow-ups (2026-11-30) ----------------------------------------------------------------


async def test_a_status_copied_from_the_main_figure_does_not_block_a_redraw(app, async_db_session):
    """An inherited status is no decision on this card (it shows as To check while it does not
    hold): a redraw is allowed and ends it (the new crop must be decided on its own)."""
    from marcus.core.models import InheritedStatus

    db = async_db_session
    token, seeded = await _seeded(db)
    seg, main = seeded.segment_ids
    cur = await db.scalar(select(Curation).where(Curation.segment_id == seg))
    cur.status = "accepted"
    db.add(InheritedStatus(segment_id=seg, main_id=main))
    await db.commit()
    resp = await _redraw(app, token, seg, [100, 100, 300, 300])
    assert resp.status_code == 200, resp.text
    status = await db.scalar(_fresh(select(Curation.status).where(Curation.segment_id == seg)))
    assert status == "unchecked"
    gone = await db.scalar(_fresh(select(InheritedStatus).where(InheritedStatus.segment_id == seg)))
    assert gone is None


async def test_a_redrawn_box_keeps_the_segmenters_box_for_the_cache(app, async_db_session):
    """The segmentation cache holds what the segmenter found: a redrawn box goes in with its
    first box and crop (a new drawn box stays out)."""
    db = async_db_session
    token, seeded = await _seeded(db)
    resp = await _redraw(app, token, seeded.segment_ids[0], [100, 100, 300, 300])
    assert resp.status_code == 200
    resp = await _redraw(app, token, seeded.segment_ids[0], [120, 120, 320, 320])
    assert resp.status_code == 200  # a second redraw keeps the first box as the original
    resp = await _add(app, token, seeded.paper_id, [400, 400, 600, 600])
    assert resp.status_code == 201

    def store(s):
        s.query(SegCache).filter(SegCache.paper_id == seeded.paper_id).delete()
        _store_seg_cache(s, s.get(Paper, seeded.paper_id), "segv-test")
        return s.query(SegCache).filter(SegCache.paper_id == seeded.paper_id).one().payload

    payload = await db.run_sync(store)
    got = {g["idx"]: (g["bbox"], g["image_sha256"]) for g in payload["segments"]}
    assert got == {0: ([0, 0, 10, 10], "0" * 64), 1: ([5, 5, 50, 60], "1" * 64)}


async def test_add_box_takes_a_crop_cut_before_the_lock(app, async_db_session):
    """The route cuts the crop in a thread before it locks the paper; the core then only writes
    rows (no image work under the lock)."""
    from marcus.core.boxes import add_box

    db = async_db_session
    _, seeded = await _seeded(db)
    storage.page_image_path(seeded.paper_id, 0).unlink()  # no page file: the core must not read it
    seg = await db.run_sync(
        lambda s: add_box(
            s, seeded.paper_id, 0, [100, 100, 300, 300], crop=("a" * 64, (1000, 1400))
        )
    )
    await db.commit()
    assert seg.image_sha256 == "a" * 64 and seg.idx == 900
