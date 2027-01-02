from marcus.core.enums import StepKind
from marcus.core.queues import TIME_LIMITS, time_limits_for


def test_docling_limits_scale_with_pages():
    assert time_limits_for(StepKind.DOCLING, None) == (300, 360)
    assert time_limits_for(StepKind.DOCLING, 15) == (300, 360)
    assert time_limits_for(StepKind.DOCLING, 100) == (1260, 1320)


def test_other_kinds_are_static():
    for kind, limits in TIME_LIMITS.items():
        if kind is not StepKind.DOCLING:
            assert time_limits_for(kind, 100) == limits


def test_every_ocsr_engine_has_the_ocsr_limits():
    """DECIMER 3 reads printed and hand-drawn drawings with one model, loaded at worker start:
    decimer-hand no longer needs its own longer limit (it had one while DECIMER 2 loaded its
    hand-drawn model on the first request)."""
    from marcus.core.enums import Engine
    from marcus.core.queues import ENGINE_TIME_LIMITS

    assert ENGINE_TIME_LIMITS == {}
    engines = (None, Engine.DECIMER, Engine.DECIMER_HAND, "decimer-hand", "molnextr", Engine.FAKE)
    for engine in engines:
        assert time_limits_for(StepKind.OCSR, None, engine) == TIME_LIMITS[StepKind.OCSR]
