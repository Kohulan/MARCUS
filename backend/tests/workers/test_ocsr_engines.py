"""OCSR engine configuration, preload hook and the DECIMER engine wrapper (no torch, no DECIMER).

The DECIMER tests run the real `marcus.workers.ocsr.decimer` against a stub `torch` and a stub
`DECIMER` package with decimer 3.1.1's interface (`load_models`, `predict_SMILES` with `model`,
`output`, `backend`) that returns CXSMILES.
"""

import sys
import textwrap
import types
import weakref

import pytest
from celery.signals import worker_process_init

from marcus.core.enums import Engine
from marcus.workers import ocsr, runtime
from marcus.workers.ocsr import base, decimer
from marcus.workers.ocsr.base import OcsrResult


@pytest.fixture(autouse=True)
def _registry(monkeypatch):
    monkeypatch.setattr(base, "FACTORIES", dict(base.FACTORIES))
    monkeypatch.setattr(base, "PRELOAD", set(base.PRELOAD))
    monkeypatch.setattr(base, "_ENGINES", {})
    monkeypatch.delenv("MARCUS_OCSR_ENGINES", raising=False)


# --- configuration -----------------------------------------------------------------------


def test_no_engines_configured_by_default():
    assert base.configured_engines() == []
    assert ocsr.register_configured_engines() == []


def test_configured_engines_parse_and_dedupe(monkeypatch):
    monkeypatch.setenv("MARCUS_OCSR_ENGINES", " decimer, decimer-hand ,decimer,")
    assert base.configured_engines() == [Engine.DECIMER, Engine.DECIMER_HAND]


def test_unknown_engine_is_a_config_error(monkeypatch):
    monkeypatch.setenv("MARCUS_OCSR_ENGINES", "decimer,bogus")
    with pytest.raises(RuntimeError, match="MARCUS_OCSR_ENGINES"):
        base.configured_engines()


def test_unbuilt_engine_is_refused_at_start(monkeypatch):
    monkeypatch.setattr(ocsr, "ENGINE_MODULES", {Engine.DECIMER: "marcus.workers.ocsr.decimer"})
    monkeypatch.setenv("MARCUS_OCSR_ENGINES", "molnextr")
    with pytest.raises(RuntimeError, match="not available in this build"):
        ocsr.register_configured_engines()


def test_decimer_worker_registers_and_preloads_both(monkeypatch):
    """DECIMER 3: one model for both engines, loaded at worker start."""
    monkeypatch.setenv("MARCUS_OCSR_ENGINES", "decimer,decimer-hand")
    assert ocsr.register_configured_engines() == [Engine.DECIMER, Engine.DECIMER_HAND]
    assert {"decimer", "decimer-hand"} <= set(base.FACTORIES)
    assert {"decimer", "decimer-hand"} <= base.PRELOAD


def test_only_configured_engines_are_registered(monkeypatch):
    monkeypatch.setenv("MARCUS_OCSR_ENGINES", "decimer")
    ocsr.register_configured_engines()
    assert "decimer" in base.FACTORIES
    assert "decimer-hand" not in base.FACTORIES
    with pytest.raises(RuntimeError, match="not available"):
        base.get_engine(Engine.DECIMER_HAND)


def test_decimer_register_rejects_other_engines():
    with pytest.raises(ValueError):
        decimer.register(Engine.MOLNEXTR)


# --- preload at pool process start ---------------------------------------------------------


class StubEngine:
    def __init__(self, name):
        self.name = name
        self.version = "stub"
        self.loaded = 0

    def load(self):
        self.loaded += 1

    def predict(self, image):
        return OcsrResult("C", None)


def _connected(signal, func) -> bool:
    for _, ref in signal.receivers:
        target = ref() if isinstance(ref, weakref.ReferenceType) else ref
        if target is func:
            return True
    return False


def test_preload_hook_connected_to_worker_process_init():
    assert _connected(worker_process_init, base.preload_engines)


def test_preload_loads_preload_engines_only(monkeypatch):
    normal, hand = StubEngine("decimer"), StubEngine("decimer-hand")
    base.register_engine(Engine.DECIMER, lambda: normal)
    base.register_engine(Engine.DECIMER_HAND, lambda: hand, preload=False)
    monkeypatch.setenv("MARCUS_OCSR_ENGINES", "decimer,decimer-hand")
    monkeypatch.setattr(runtime, "in_pool_process", lambda: True)
    aborted = []
    monkeypatch.setattr(runtime, "abort_worker", lambda: aborted.append(True))

    base.preload_engines(sender=None)

    assert normal.loaded == 1 and hand.loaded == 0 and not aborted
    assert set(base._ENGINES) == {"decimer"}
    assert base.get_engine(Engine.DECIMER) is normal and normal.loaded == 1  # reused
    assert base.get_engine(Engine.DECIMER_HAND) is hand and hand.loaded == 1  # first request


def test_preload_skips_registered_but_unconfigured_engines(monkeypatch):
    normal = StubEngine("decimer")
    base.register_engine(Engine.DECIMER, lambda: normal)
    monkeypatch.setattr(runtime, "in_pool_process", lambda: True)
    base.preload_engines(sender=None)  # MARCUS_OCSR_ENGINES unset
    assert normal.loaded == 0


def test_preload_failure_stops_the_worker(monkeypatch):
    def broken():
        raise OSError("weights missing")

    base.register_engine(Engine.DECIMER, broken)
    monkeypatch.setenv("MARCUS_OCSR_ENGINES", "decimer")
    monkeypatch.setattr(runtime, "in_pool_process", lambda: True)
    aborted = []
    monkeypatch.setattr(runtime, "abort_worker", lambda: aborted.append(True))
    base.preload_engines(sender=None)
    assert aborted == [True]


def test_preload_does_nothing_outside_a_pool_process(monkeypatch):
    called = []
    base.register_engine(Engine.DECIMER, lambda: called.append("load"))
    monkeypatch.setenv("MARCUS_OCSR_ENGINES", "decimer")
    monkeypatch.setattr(runtime, "abort_worker", lambda: called.append("abort"))
    assert runtime.in_pool_process() is False  # pytest runs in billiard's MainProcess
    base.preload_engines(sender=None)
    assert called == []


# --- DecimerEngine against stub torch / DECIMER --------------------------------------------

FAKE_DECIMER = textwrap.dedent(
    """
    LOADS = []
    CALLS = []
    ANSWER = {"cx": "CCO"}


    def load_models(printed=True, hand_drawn=False, v2=False, *, backend="onnx"):
        LOADS.append((printed, hand_drawn, v2, backend))


    def predict_SMILES(image_input, confidence=False, hand_drawn=False, *, model="auto",
                       output="smiles", postprocess=True, backend="onnx", coordinates=False,
                       second_look=True):
        CALLS.append(dict(image=image_input, hand_drawn=hand_drawn, model=model, output=output,
                          backend=backend, confidence=confidence, second_look=second_look))
        return ANSWER["cx"]
    """
)


def _stub_torch(cuda: bool, allocated: int) -> types.ModuleType:
    torch = types.ModuleType("torch")
    torch.cuda = types.SimpleNamespace(
        is_available=lambda: cuda, memory_allocated=lambda *a: allocated
    )
    return torch


@pytest.fixture
def fake_decimer(monkeypatch, tmp_path):
    """Stub torch + DECIMER package and a baked model folder; returns the stub module setup."""
    for name in ("DECIMER", "DECIMER.decimer"):
        monkeypatch.delitem(sys.modules, name, raising=False)
    pkg = tmp_path / "pkg" / "DECIMER"
    pkg.mkdir(parents=True)
    (pkg / "__init__.py").write_text("")
    (pkg / "decimer.py").write_text(FAKE_DECIMER)
    monkeypatch.syspath_prepend(str(tmp_path / "pkg"))
    models = tmp_path / "models"
    (models / decimer.MODEL_FOLDER).mkdir(parents=True)
    (models / decimer.MODEL_FOLDER / "model.safetensors").write_bytes(b"w")
    # setenv first, so the variables the engine sets are removed again after the test
    monkeypatch.setenv(decimer.MODEL_DIR_ENV, str(models))
    monkeypatch.setenv(decimer.DEVICE_ENV, "x")
    monkeypatch.delenv(decimer.DEVICE_ENV)
    monkeypatch.delenv(decimer.SECOND_LOOK_ENV, raising=False)
    monkeypatch.setattr(decimer, "_predict", None)
    monkeypatch.setitem(decimer._device, "name", None)
    monkeypatch.setattr(decimer, "decimer_version", lambda: "3.1.1")
    from marcus.workers import gpu

    prepared = []
    monkeypatch.setattr(gpu, "prepare_torch", lambda: prepared.append(True))

    def setup(cuda=False, allocated=0):
        monkeypatch.setitem(sys.modules, "torch", _stub_torch(cuda, allocated))
        import DECIMER.decimer as module

        module.prepared = prepared
        return module

    yield setup
    for name in ("DECIMER", "DECIMER.decimer"):
        sys.modules.pop(name, None)


def test_engine_loads_the_model_once_and_warms_up(fake_decimer):
    module = fake_decimer()
    engine = decimer.DecimerEngine(hand_drawn=False)
    assert engine.name == Engine.DECIMER and engine.version == "3.1.1"
    engine.load()

    assert module.prepared == [True]  # thread caps and GPU share before the model loads
    assert module.LOADS == [(True, False, False, "torch")]
    assert len(module.CALLS) == 1  # one warm-up prediction: the first step pays no warm-up
    assert module.CALLS[0]["model"] == "v3" and module.CALLS[0]["backend"] == "torch"
    assert decimer._device["name"] == "cpu"

    engine.load()
    assert module.LOADS == [(True, False, False, "torch")]


def test_hand_engine_shares_the_model_and_asks_for_hand_drawn(fake_decimer, tmp_path):
    module = fake_decimer()
    decimer.DecimerEngine(hand_drawn=False).load()
    hand = decimer.DecimerEngine(hand_drawn=True)
    assert hand.name == Engine.DECIMER_HAND and hand.version == "3.1.1-hand"
    hand.load()
    assert len(module.LOADS) == 1  # the same model

    hand.predict(tmp_path / "x.png")  # Path in, str to predict_SMILES
    call = module.CALLS[-1]
    assert call == dict(image=str(tmp_path / "x.png"), hand_drawn=True, model="v3",
                        output="cxsmiles", backend="torch", confidence=False, second_look=True)  # fmt: skip


def test_hand_engine_alone_loads_the_model(fake_decimer):
    module = fake_decimer()
    decimer.DecimerEngine(hand_drawn=True).load()
    assert module.LOADS == [(True, False, False, "torch")]


def test_predict_keeps_the_smiles_and_the_r_group_labels(fake_decimer):
    from marcus.core.rgroups import rgroup_labels

    module = fake_decimer()
    engine = decimer.DecimerEngine(hand_drawn=False)
    engine.load()

    module.ANSWER["cx"] = "CO* |$;;R1$|"
    labelled = engine.predict("/data/crop.png")
    assert labelled.smiles == "CO*"
    assert labelled.molfile is not None
    assert rgroup_labels(labelled.smiles, labelled.molfile) == ["R1"]

    module.ANSWER["cx"] = "CC(=O)Oc1ccccc1C(=O)O"
    assert engine.predict("/data/crop.png") == OcsrResult("CC(=O)Oc1ccccc1C(=O)O", None)


def test_second_look_off_is_passed_and_named_in_the_version(fake_decimer, monkeypatch):
    monkeypatch.setenv(decimer.SECOND_LOOK_ENV, "0")
    module = fake_decimer()
    engine = decimer.DecimerEngine(hand_drawn=False)
    assert engine.version == "3.1.1+sl0"  # the OCSR cache never mixes the two settings
    assert decimer.DecimerEngine(hand_drawn=True).version == "3.1.1+sl0-hand"
    engine.load()
    engine.predict("/data/crop.png")
    assert [c["second_look"] for c in module.CALLS] == [False, False]  # warm-up and the call


@pytest.mark.parametrize(
    "value, on",
    [("", True), ("1", True), ("true", True), ("0", False), ("false", False), ("OFF", False),
     ("no", False)],
)  # fmt: skip
def test_second_look_switch(monkeypatch, value, on):
    monkeypatch.setenv(decimer.SECOND_LOOK_ENV, value)
    assert decimer.second_look() is on


def test_model_on_the_gpu_when_cuda_is_visible(fake_decimer):
    fake_decimer(cuda=True, allocated=1024)
    decimer.DecimerEngine(hand_drawn=False).load()
    assert decimer._device["name"] == "cuda"


def test_model_left_on_the_cpu_with_cuda_visible_is_refused(fake_decimer):
    fake_decimer(cuda=True, allocated=0)
    with pytest.raises(RuntimeError, match="not on the GPU"):
        decimer.DecimerEngine(hand_drawn=False).load()
    assert decimer._predict is None


def test_missing_model_is_refused(fake_decimer, tmp_path, monkeypatch):
    module = fake_decimer()
    monkeypatch.setenv(decimer.MODEL_DIR_ENV, str(tmp_path / "nothing"))
    with pytest.raises(RuntimeError, match="missing"):
        decimer.DecimerEngine(hand_drawn=False).load()
    assert module.LOADS == []


def test_predict_before_load_fails(monkeypatch):
    monkeypatch.setattr(decimer, "_predict", None)
    monkeypatch.setattr(decimer, "decimer_version", lambda: "3.1.1")
    with pytest.raises(RuntimeError, match="load"):
        decimer.DecimerEngine(hand_drawn=False).predict("/x.png")


def test_decimer_module_does_not_import_torch_or_decimer():
    import subprocess

    code = (
        "import sys, marcus.workers.ocsr.decimer; "
        "assert 'torch' not in sys.modules and 'DECIMER' not in sys.modules"
    )
    subprocess.run([sys.executable, "-c", code], check=True)


# --- recycle the pool process after an interrupted model load ------------------------------


@pytest.fixture
def no_recycle(monkeypatch):
    from marcus.workers import runtime

    monkeypatch.setattr(runtime, "_recycle_reason", None)
    return runtime


def test_recycle_handler_connected_to_task_postrun():
    from celery.signals import task_postrun

    from marcus.workers import runtime

    assert _connected(task_postrun, runtime.recycle_if_requested)


def test_recycle_handler_exits_the_pool_process_only_when_marked(no_recycle, monkeypatch):
    exits = []

    def fake_exit(code):
        exits.append(code)
        raise SystemExit(code)

    monkeypatch.setattr(no_recycle.os, "_exit", fake_exit)
    monkeypatch.setattr(no_recycle, "in_pool_process", lambda: True)

    no_recycle.recycle_if_requested(sender=None)  # not marked: nothing
    assert exits == []

    no_recycle.request_recycle("interrupted model load")
    with pytest.raises(SystemExit):
        no_recycle.recycle_if_requested(sender=None)
    assert exits == [0]


def test_recycle_handler_never_exits_outside_a_pool_process(no_recycle, monkeypatch):
    exits = []
    monkeypatch.setattr(no_recycle.os, "_exit", lambda code: exits.append(code))
    no_recycle.request_recycle("x")
    assert no_recycle.in_pool_process() is False
    no_recycle.recycle_if_requested(sender=None)
    assert exits == []


def test_engine_version_without_loading_the_model(fake_decimer):
    """The OCSR cache lookup needs the version only: reading it never loads a model."""
    module = fake_decimer()
    decimer.register(Engine.DECIMER_HAND)
    assert base.engine_version(Engine.DECIMER_HAND) == "3.1.1-hand"
    assert base.engine_version("decimer-hand") == "3.1.1-hand"  # cached per process
    assert module.LOADS == [] and decimer._predict is None
    assert "decimer-hand" not in base._ENGINES


def test_engine_version_of_a_loaded_engine_is_its_version(monkeypatch):
    class E:
        name = Engine.DECIMER
        version = "v-loaded"

        def load(self):
            pass

    monkeypatch.setitem(base.FACTORIES, "decimer", E)
    base.get_engine(Engine.DECIMER)
    assert base.engine_version(Engine.DECIMER) == "v-loaded"


def test_engine_version_refuses_fake_and_unknown():
    with pytest.raises(RuntimeError):
        base.engine_version(Engine.FAKE)
    with pytest.raises(RuntimeError):
        base.engine_version(Engine.MOLSCRIBE)
