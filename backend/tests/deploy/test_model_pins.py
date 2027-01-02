"""The OCSR package pins: the images install what docker/MODEL_PINS.md names, and the stored engine
version is built from those pins (marcus.workers.ocsr.torch_common.package_commit)."""

import re
from pathlib import Path

from marcus.workers.ocsr import decimer, molparser

DOCKER = Path(__file__).resolve().parents[2] / "docker"
MOLPARSER_LIB = "f8f1e2138de92218992772b6699e7c43867f3585"
DECIMER_VERSION = "3.1.2"
# decimer 3.1.2 DECIMER/decimer.py V3_TORCH_MODEL_SPEC (the checksum the package itself checks)
DECIMER_TORCH_ZIP = "21801872cb3950c23610b87d47879471e5ebef16dc2112e16e73a8130be1b4b4"
DECIMER_TORCH_URL = "https://zenodo.org/records/25454666/files/decimer_v3_torch.zip?download=1"


def test_the_torch_image_no_longer_installs_molnextr():
    """MolParser replaced MolNexTR (2026-11-25): neither its package nor its 1.1 GB checkpoint."""
    dockerfile = (DOCKER / "Dockerfile.torch").read_text()
    assert "MolNexTR.git@" not in dockerfile
    assert "molnextr_best.pth" not in dockerfile


def test_the_molparser_image_installs_the_pinned_library_and_model():
    dockerfile = (DOCKER / "Dockerfile.molparser").read_text()
    assert re.findall(r"dptech-corp/MolParser\.git@([0-9a-f]{40})", dockerfile) == [MOLPARSER_LIB]
    assert f"ARG MODEL_REV={molparser.MODEL_REVISION}" in dockerfile
    # every model file is fetched with its checksum, at the pinned revision
    adds = re.findall(r"ADD --checksum=sha256:[0-9a-f]{64} [^\n]*\n\s+\$\{HF\}/(\S+) ", dockerfile)
    assert "model.safetensors" in adds and len(adds) == 11
    assert "ENV" in dockerfile and "HF_HUB_OFFLINE=1" in dockerfile


def test_model_pins_names_the_same_molparser_pins_and_engine_version():
    pins = (DOCKER / "MODEL_PINS.md").read_text()
    row = next(line for line in pins.splitlines() if line.startswith("| molparser (engine"))
    assert f"`{MOLPARSER_LIB}`" in row
    assert f"version `{MOLPARSER_LIB[:7]}+{molparser.MODEL_REVISION[:7]}`" in row
    model = next(line for line in pins.splitlines() if line.startswith("| MolParser-Mobile-V2"))
    assert f"`{molparser.MODEL_REVISION}`" in model and "CC BY-NC-SA 4.0" in model


def test_the_decimer_image_installs_decimer_3_and_its_pinned_model():
    dockerfile = (DOCKER / "Dockerfile.decimer").read_text()
    assert set(re.findall(r"decimer==(\S+)", dockerfile)) == {DECIMER_VERSION}
    assert "--no-deps decimer==" in dockerfile
    adds = re.findall(r"ADD --checksum=sha256:([0-9a-f]{64}) \\\n\s+(\S+) ", dockerfile)
    assert adds == [(DECIMER_TORCH_ZIP, DECIMER_TORCH_URL)]
    assert f"/opt/models/decimer/{decimer.MODEL_FOLDER}/model.safetensors" in dockerfile
    assert f"DECIMER_MODEL_DIR={decimer.DEFAULT_MODEL_DIR}" in dockerfile


def test_the_tf_image_no_longer_runs_the_decimer_engines():
    """worker-decimer left the TF image (DECIMER 3, 2027-01-02); its test target does not test
    the DECIMER engines any more."""
    dockerfile = (DOCKER / "Dockerfile.tf").read_text()
    assert "test_decimer_ocsr.py" not in dockerfile
    cmd = 'CMD ["pytest", "-m", "ml", "tests/workers/test_decimer_segmenter.py", "-q"]'
    assert cmd in dockerfile


def test_model_pins_names_the_same_decimer_pins():
    pins = (DOCKER / "MODEL_PINS.md").read_text()
    section = pins.split("## DECIMER image (`docker/Dockerfile.decimer`)", 1)[1]
    section = section.split("\n## ", 1)[0]
    row = next(line for line in section.splitlines() if line.startswith("| decimer (engines"))
    assert f"{DECIMER_VERSION} from PyPI" in row and f"`{DECIMER_VERSION}-hand`" in row
    model = next(line for line in section.splitlines() if line.startswith("| DECIMER 3 weights"))
    assert f"`{DECIMER_TORCH_ZIP}`" in model and "25454666" in model
