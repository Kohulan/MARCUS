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


def test_decimer_ocsr_has_its_own_limits():
    """DECIMER 3's second look reads an unsure picture up to three times (max 20.6 s measured on
    an idle V100): both DECIMER engines get twice the ocsr limit, the others keep it."""
    from marcus.core.enums import Engine
    from marcus.core.queues import ENGINE_TIME_LIMITS

    assert ENGINE_TIME_LIMITS == {
        (StepKind.OCSR, Engine.DECIMER): (60, 75),
        (StepKind.OCSR, Engine.DECIMER_HAND): (60, 75),
    }
    for engine in (Engine.DECIMER, Engine.DECIMER_HAND, "decimer", "decimer-hand"):
        assert time_limits_for(StepKind.OCSR, None, engine) == (60, 75)
    for engine in (None, Engine.MOLPARSER, Engine.MOLSCRIBE, "molnextr", Engine.FAKE):
        assert time_limits_for(StepKind.OCSR, None, engine) == TIME_LIMITS[StepKind.OCSR]
