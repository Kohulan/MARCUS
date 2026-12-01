"""Fixed [nn] numbers (marcus.core.numbers; curator test 2026-11-30, owner: fixed numbers)."""

import uuid
from types import SimpleNamespace

from marcus.core.numbers import review_order


def seg(name: str, page: int, idx: int):
    return SimpleNamespace(id=uuid.uuid5(uuid.NAMESPACE_DNS, name), page=page, idx=idx)


def test_review_order_puts_built_structures_after_their_scaffold_and_repeats_last():
    a, scaffold, c = seg("a", 0, 0), seg("scaffold", 0, 1), seg("c", 1, 0)
    built1, built2 = seg("b1", 0, 10_001), seg("b2", 0, 10_002)
    orphan = seg("orphan", 1, 10_001)  # its scaffold is not listed: stays at its own place
    repeat = seg("repeat", 0, 2)
    built_from = {built1.id: scaffold.id, built2.id: scaffold.id, orphan.id: uuid.uuid4()}
    order = review_order(
        [c, built2, repeat, a, orphan, built1, scaffold], built_from, {repeat.id}
    )
    assert order == [a.id, scaffold.id, built1.id, built2.id, c.id, orphan.id, repeat.id]
