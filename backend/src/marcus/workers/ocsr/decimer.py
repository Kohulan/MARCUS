"""DECIMER OCSR engines `decimer` and `decimer-hand` (DECIMER 3, PyTorch, q.decimer worker).

DECIMER 3 replaced DECIMER 2 (decimer 2.8.0 on TensorFlow) on the owner's decision of 2027-01-02.
Model: "DECIMER v3 open" (decimer 3.1.2, weights MIT, Zenodo record 25454666
`decimer_v3_torch.zip`), run with the package's PyTorch backend:

    predict_SMILES(path, hand_drawn=..., model="v3", output="cxsmiles", backend="torch")

with the package's defaults otherwise (post-processing on). `second_look` (decimer 3.1.2: an
unsure reading is read again without the caption and in two more versions, the best reading
kept) follows MARCUS_DECIMER_SECOND_LOOK; off, the readings are decimer 3.0's, and the engine
version says so (`3.1.2+sl0`), so the OCSR cache never mixes the two.
`model="v3"`, never "auto": nothing can route to the DECIMER 2 models, which are not in the
image. DECIMER 3 reads printed and hand-drawn drawings with the same model (decimer 3.1.1: 78.0 %
against 72.5 % for the DECIMER 2 hand-drawn model on its 5,088-image hand-drawn benchmark), so
`decimer-hand` runs the same model; it keeps its own name and version (`3.1.2-hand`), so stored
results and the OCSR cache stay apart and the user's choice stays as it was.

Output: CXSMILES. R groups are `*` atoms in the SMILES with their labels in the extension
(`CO* |$;;R1$|`); as for MolParser, the stored SMILES is the part before the extension and a
molfile is written only when a `*` atom has a label (marcus.workers.ocsr.cxsmiles), so the
labels reach marcus.core.rgroups. DECIMER 2's bracket tokens ([R1], [X]) now come only from
results stored before the change.

Weights are baked into the image (docker/Dockerfile.decimer) at DECIMER_MODEL_DIR: the package
never downloads. Before the model loads: torch thread caps and the GPU memory share
(marcus.workers.gpu.prepare_torch); the device is CUDA when torch sees a GPU, else the CPU
(DECIMER_DEVICE). The model loads and warms up once per process when the pool process starts
(base.preload_engines); both engines share it. This module imports neither torch nor DECIMER
at import time.
"""

import logging
import os
import threading
import time
from collections.abc import Callable
from importlib.metadata import version as package_version
from pathlib import Path

from marcus.core.enums import Engine
from marcus.workers.ocsr.base import OcsrResult, register_engine
from marcus.workers.ocsr.cxsmiles import labelled_molfile, smiles_part
from marcus.workers.ocsr.torch_common import warm_up

log = logging.getLogger(__name__)

MODEL_DIR_ENV = "DECIMER_MODEL_DIR"  # read by the package (DECIMER.runtime.model_dir)
DEFAULT_MODEL_DIR = "/opt/models/decimer"
MODEL_FOLDER = "decimer_v3_torch"  # decimer 3.1.2 V3_TORCH_MODEL_SPEC.folder
DEVICE_ENV = "DECIMER_DEVICE"  # read by the package when the model loads
SECOND_LOOK_ENV = "MARCUS_DECIMER_SECOND_LOOK"
# How the package is called; the image (path), hand_drawn and second_look come per call.
PREDICT_OPTIONS = {"model": "v3", "output": "cxsmiles", "backend": "torch"}

_lock = threading.Lock()
_predict: Callable | None = None  # DECIMER.decimer.predict_SMILES, once the model is loaded
_device: dict = {"name": None}


def decimer_version() -> str:
    return package_version("decimer")


def second_look() -> bool:
    """MARCUS_DECIMER_SECOND_LOOK: on unless 0 / false / no / off."""
    raw = os.environ.get(SECOND_LOOK_ENV, "").strip().lower()
    return raw not in ("0", "false", "no", "off")


def engine_version(hand_drawn: bool) -> str:
    """`3.1.2`, `3.1.2-hand`; with second_look off `3.1.2+sl0`, `3.1.2+sl0-hand`."""
    return decimer_version() + ("" if second_look() else "+sl0") + ("-hand" if hand_drawn else "")


def model_path() -> Path:
    return Path(os.environ.get(MODEL_DIR_ENV) or DEFAULT_MODEL_DIR) / MODEL_FOLDER


def result_of(cxsmiles: str) -> OcsrResult:
    """The OcsrResult of one DECIMER 3 reading (CXSMILES)."""
    return OcsrResult(smiles_part(cxsmiles), labelled_molfile(cxsmiles))


def _load() -> None:
    """Load the DECIMER 3 model once per process, then one warm-up prediction."""
    global _predict
    with _lock:
        if _predict is not None:
            return
        from marcus.workers import gpu

        gpu.prepare_torch()
        path = model_path()
        if not (path / "model.safetensors").is_file():
            raise RuntimeError(f"DECIMER 3 model missing at {path} (baked into the image)")
        os.environ.setdefault(MODEL_DIR_ENV, str(path.parent))

        import torch

        cuda = torch.cuda.is_available()
        os.environ.setdefault(DEVICE_ENV, "cuda" if cuda else "cpu")
        start = time.monotonic()
        from DECIMER import decimer as module

        module.load_models(printed=True, backend="torch")
        if cuda and os.environ[DEVICE_ENV].startswith("cuda") and not torch.cuda.memory_allocated():
            raise RuntimeError("DECIMER 3 model is not on the GPU although CUDA is visible")
        _device["name"] = os.environ[DEVICE_ENV]
        log.info(
            "DECIMER %s loaded on %s in %.1f s (second_look %s)",
            decimer_version(),
            _device["name"],
            time.monotonic() - start,
            "on" if second_look() else "off",
        )
        look = second_look()

        def predict(path: str, hand_drawn: bool) -> str:
            return module.predict_SMILES(
                path, hand_drawn=hand_drawn, second_look=look, **PREDICT_OPTIONS
            )

        warm_up("decimer", lambda p: predict(p, hand_drawn=False))
        _predict = predict


class DecimerEngine:
    def __init__(self, hand_drawn: bool) -> None:
        self.hand_drawn = hand_drawn
        self.name = Engine.DECIMER_HAND if hand_drawn else Engine.DECIMER
        self.version = engine_version(hand_drawn)

    def load(self) -> None:
        _load()

    def predict(self, image: Path) -> OcsrResult:
        if _predict is None:
            raise RuntimeError("DecimerEngine.predict() called before load()")
        return result_of(_predict(str(image), self.hand_drawn))


def register(name: Engine) -> None:
    """Called by marcus.workers.ocsr for each configured engine of this module. Both engines
    preload: they share one model, so the second load costs nothing."""
    if Engine(name) is Engine.DECIMER:
        register_engine(Engine.DECIMER, lambda: DecimerEngine(hand_drawn=False))
    elif Engine(name) is Engine.DECIMER_HAND:
        register_engine(Engine.DECIMER_HAND, lambda: DecimerEngine(hand_drawn=True))
    else:
        raise ValueError(f"not a DECIMER engine: {name!r}")
