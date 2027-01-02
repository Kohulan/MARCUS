"""DECIMER 3 OCSR engines (normal and hand-drawn) in the DECIMER image.

Runs only in the DECIMER image (needs torch, decimer 3.1.2 and the baked weights), with no
network:

  docker compose -p marcus-v2 run --rm worker-decimer-test
  (= pytest -m ml tests/workers/test_decimer_ocsr.py -q -s)

The three crops are v2's segmenter output for synth_015.pdf; tests/fixtures/v1_decimer.json
holds their true structures (the PDF's source SMILES) and what DECIMER 2 gave in v1. EXPECTED is
what DECIMER 3.1.1 and 3.1.2 gave on them in this image (CPU, 2027-01-02); the truth check (full InChIKey)
does not depend on it: DECIMER 3 reads all three right (DECIMER 2: one of three).

The tests share one process and its loaded model, in file order: the preload test runs first
(it is what a worker pool process does at start).
"""

import hashlib
import json
import time
import uuid
from pathlib import Path

import pytest

from marcus.core.enums import Engine
from marcus.core.rgroups import rgroup_labels
from marcus.core.storage import image_job_path
from marcus.workers import runtime

pytestmark = pytest.mark.ml

FIXTURES = Path(__file__).resolve().parent.parent / "fixtures"
V1 = json.loads((FIXTURES / "v1_decimer.json").read_text())
DECIMER_VERSION = "3.1.2"  # docker/MODEL_PINS.md
EXPECTED = {
    "ocsr/synth015_p0_i0.png": (
        "C[C@H](/C=C/[C@H](C)C(C)(C)O)[C@H]1CC[C@@H]2C3=C[C@@H]([C@@]4(C)C[C@H](CC[C@]4(C)"
        "[C@@]3(C)CC[C@]12C)O)O"
    ),
    "ocsr/synth015_p1_i1.png": "C1=C(C=CC(=C1)O)/C=C/C(=O)C2=C(C=C(C=C2O)O)O",
    "ocsr/synth015_p2_i0.png": "CC1(C)[C@H]2CC[C@]1(C)[C@H](C2)O",
}


def inchikey(smiles: str) -> str:
    from rdkit import Chem

    mol = Chem.MolFromSmiles(smiles)
    assert mol is not None, f"invalid SMILES {smiles!r}"
    return Chem.MolToInchiKey(mol)


def crop_path(crop: dict) -> Path:
    path = FIXTURES / crop["file"]
    assert hashlib.sha256(path.read_bytes()).hexdigest() == crop["sha256"]
    return path


@pytest.fixture(scope="module")
def ocsr_modules():
    from marcus.workers import ocsr
    from marcus.workers.ocsr import base, decimer

    return ocsr, base, decimer


def test_preload_hook_loads_the_model_for_both_engines(monkeypatch, ocsr_modules):
    """What a q.decimer pool process does at start: both engines registered and loaded, one
    model between them."""
    ocsr, base, decimer = ocsr_modules
    monkeypatch.setenv("MARCUS_OCSR_ENGINES", "decimer,decimer-hand")
    ocsr.register_configured_engines()
    monkeypatch.setattr(runtime, "in_pool_process", lambda: True)
    aborted = []
    monkeypatch.setattr(runtime, "abort_worker", lambda: aborted.append(True))

    start = time.monotonic()
    base.preload_engines(sender=None)
    seconds = time.monotonic() - start
    print(f"\npreload (load + warm-up): {seconds:.1f} s on {decimer._device['name']}")

    assert not aborted
    assert {"decimer", "decimer-hand"} <= set(base._ENGINES)


def test_three_fixture_segments_read_right(ocsr_modules):
    _, base, _ = ocsr_modules
    engine = base.get_engine(Engine.DECIMER)
    assert len(V1["crops"]) == 3
    for crop in V1["crops"]:
        start = time.monotonic()
        result = engine.predict(crop_path(crop))
        print(f"\n{crop['file']}: {time.monotonic() - start:.1f} s  {result.smiles}")
        assert result.molfile is None  # no R group: no molfile
        assert result.smiles == EXPECTED[crop["file"]], crop["file"]
        assert inchikey(result.smiles) == crop["truth"]["inchikey"], crop["file"]  # independent


def test_hand_engine_reads_with_the_same_model(ocsr_modules):
    _, base, _ = ocsr_modules
    hand = base.get_engine(Engine.DECIMER_HAND)
    crop = V1["crops"][1]
    assert hand.predict(crop_path(crop)).smiles == EXPECTED[crop["file"]]


def test_versions_are_the_installed_decimer_package(ocsr_modules):
    _, base, decimer = ocsr_modules
    assert base.get_engine(Engine.DECIMER).version == DECIMER_VERSION
    assert decimer.DecimerEngine(hand_drawn=True).version == DECIMER_VERSION + "-hand"
    assert decimer.decimer_version() == DECIMER_VERSION


def test_r_group_labels_reach_the_molfile(ocsr_modules, tmp_path):
    """A drawing with a labelled R group: the SMILES keeps `*`, the molfile carries the label,
    so marcus.core.rgroups reads R1 (as from MolParser)."""
    from rdkit import Chem
    from rdkit.Chem.Draw import rdMolDraw2D

    _, base, _ = ocsr_modules
    drawer = rdMolDraw2D.MolDraw2DCairo(400, 300)
    drawer.DrawMolecule(Chem.MolFromSmiles("*c1ccc(O)cc1 |$R1;;;;;;;$|"))
    drawer.FinishDrawing()
    path = tmp_path / "r1.png"
    path.write_bytes(drawer.GetDrawingText())

    result = base.get_engine(Engine.DECIMER).predict(path)
    print(f"\nR-group drawing: {result.smiles}")
    assert "*" in result.smiles and result.molfile is not None
    assert rgroup_labels(result.smiles, result.molfile) == ["R1"]


@pytest.mark.parametrize(
    "smiles",
    [
        "OC[C@@H](NC(=O)C(Cl)Cl)[C@H](O)C1=CC=C([N+]([O-])=O)C=C1",  # green Cl
        "OC(=O)C1=CC=CS1",  # yellow S
    ],
)
def test_a_dark_mode_drawing_keeps_its_coloured_atoms(ocsr_modules, tmp_path, smiles):
    """A dark-mode screenshot (RDKit dark mode: coloured atom labels on black). decimer 3.1.1
    lost the Cl and the S here (dichloro to isopropyl, thiophene to cyclopentadiene); 3.1.2
    reads both right."""
    from rdkit import Chem
    from rdkit.Chem.Draw import rdMolDraw2D

    _, base, _ = ocsr_modules
    drawer = rdMolDraw2D.MolDraw2DCairo(500, 400)
    rdMolDraw2D.SetDarkMode(drawer)
    drawer.DrawMolecule(Chem.MolFromSmiles(smiles))
    drawer.FinishDrawing()
    path = tmp_path / "dark.png"
    path.write_bytes(drawer.GetDrawingText())

    result = base.get_engine(Engine.DECIMER).predict(path)
    print(f"\ndark-mode drawing: {result.smiles}")
    assert inchikey(result.smiles) == inchikey(smiles)

def test_ocsr_handler_with_decimer(ocsr_modules):
    """The real handler path (image job input)."""
    from marcus.workers.ocsr.handler import ocsr
    from tests.workers.helpers import view

    crop = V1["crops"][2]
    job = uuid.uuid4()
    dest = image_job_path(job)
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(crop_path(crop).read_bytes())

    out = ocsr(view(image_job_id=job, engine="decimer"), None)

    assert out["valid"] is True
    assert out["molfile"] is None
    assert out["engine_version"] == DECIMER_VERSION
    assert out["smiles"] == EXPECTED[crop["file"]]
