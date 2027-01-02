"""R-group labels from an engine's CXSMILES, for the engines that write one (MolParser, DECIMER 3).

Both give R groups as bare `*` atoms in the SMILES, with the drawn labels in the CXSMILES
extension (`|$;;R1$|`; MolParser writes `R[1]`). Neither reads atom positions, so there is no
image molfile. Only when a `*` atom has a label is a molfile written: RDKit's, from the
CXSMILES, with the label as the atom's alias (R[1] -> R1) and a computed 2D layout, so the
labels reach marcus.core.rgroups as they do from the other engines. A computed layout is never a
template (api/depiction.py). RDKit is imported only when there is a label to read.
"""

import re

_R_LABEL = re.compile(r"^R\[([^\]]+)\]$")  # E-SMILES R[1] / R[1'] -> R1 / R1'


def alias_of(label: str) -> str:
    """The molfile alias of a CXSMILES atom label: R[n] -> Rn, any other label as it is."""
    match = _R_LABEL.match(label)
    return f"R{match.group(1)}" if match else label


def smiles_part(cxsmiles: str | None) -> str:
    """The SMILES of a CXSMILES: the part before the extension ("" for none)."""
    parts = (cxsmiles or "").split(maxsplit=1)
    return parts[0] if parts else ""


def labelled_molfile(cxsmiles: str) -> str | None:
    """A molfile with each labelled `*` atom's label as its alias and a computed 2D layout, or
    None when no `*` atom has a label or RDKit cannot read the CXSMILES."""
    if not cxsmiles or "$" not in cxsmiles:
        return None
    from rdkit import Chem
    from rdkit.Chem import AllChem
    from rdkit.rdBase import BlockLogs

    with BlockLogs():
        mol = Chem.MolFromSmiles(cxsmiles)
        if mol is None:
            return None
        labelled = False
        for atom in mol.GetAtoms():
            if atom.GetAtomicNum() == 0 and atom.HasProp("atomLabel"):
                label = atom.GetProp("atomLabel").strip()
                if label:
                    atom.SetProp("molFileAlias", alias_of(label))
                    labelled = True
        if not labelled:
            return None
        AllChem.Compute2DCoords(mol)
        return Chem.MolToMolBlock(mol)
