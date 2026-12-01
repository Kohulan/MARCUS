"""The compound ID printed by each drawing, and the compound's name (phase B item 4, owner
decision 2026-11-22).

ID: Docling reads the text in the paper's figures (OCR) into its document: `texts[]` items with a
`prov` box in PDF points (origin bottom left). Scaled by 300/72 they are in the pixels of the
300 DPI page the segments are cut from. Rule B of MARCUS-training review-feedback/phase-b/
MEASURE.md (119 labelled crops: 101 right, 2 wrong, 16 missed):

- the nearest ID-like box at most 100 px below the crop whose centre x is within the crop's
  width +- 15 %;
- else an ID-like box in the bottom 15 % of the crop (same x rule);
- ID-like: `12`, `8a`, `6′`, `(3)`, `name (3)` (the number), a single letter `a`; never `0`
  (OCR reads ring O atoms as zeros).
- per page (read_ids): not an ID box inside a drawing below the crop, and a bottom-band ID
  gives way to the same ID below another crop (atom numbers; 101 right, 0 wrong, 18 missed of
  the 119).

Name: the paper text's "<name> (<id>)", the name most often written before that ID
("salsubstolin A (1)"). A port of the measurement scripts (phase-b/scripts/compound_id_full.py,
docling_boxes.py, id_name_link.py); the two page rules came after them (measured with the same
gold, 2026-11-23). Standard library only.
"""

from __future__ import annotations

import re
from collections import Counter, defaultdict
from collections.abc import Callable, Sequence
from typing import TypeVar

SCALE = 300 / 72  # PDF points to pixels of the 300 DPI page render (pipeline.RENDER_DPI)
BELOW_PX = 100  # how far below the crop an ID may sit
INSIDE_SHARE = 0.15  # the crop's bottom share an ID may sit in (second pass)
X_PAD_SHARE = 0.15  # an ID's centre x may lie this share of the crop width outside it

_NUMBER = re.compile(r"^\(?\s*(\d{1,3}[a-z]?['′]?)\s*\)?$")
_NAMED = re.compile(r"\((\d{1,3}[a-z]?)\)\s*$")  # "Taveuniamide L (1)"
_LETTER = re.compile(r"^([a-z])$")

# "<name> (<id>)": the name written right before " (1)", whole: a chemical name is one token
# with its locants, primes, commas and brackets ("8-prenyldaidzein", "4′,7-dihydroxy-3′,5′-
# diprenylisoflavone", "7-methoxy-3-(4-methoxyphenyl)-4H-chromen-4-one"); a letter suffix takes
# the word before it ("salsubstolin A"), a class word the words before it ("betulinic acid",
# "caffeic acid methyl ester"). Read in linear time (security scan 2026-11-23 F1: one pattern
# over the whole text backtracked, O(n^2), on text an uploaded PDF controls): find each
# " (<id>)", then walk back over at most four space-separated tokens before it, never past
# the mention before it.
_ID_MENTION = re.compile(r"\s\((\d{1,3}[a-z]?)\)")
_ASCII_LETTER = re.compile(r"[A-Za-z]")
_SUFFIX = re.compile(r"[A-Z]{1,2}\d?")
MAX_NAME_TOKENS = 4
_LEAD = ",;:\"'“‘«"  # punctuation of the sentence before a name
_TRAIL = ",;:"
_PAIRS = {"(": ")", "[": "]", "{": "}"}
# a name's last word that needs the word before it ("betulinic acid"), and the words that may
# stand between ("caffeic acid methyl ester")
_CLASS = {
    "acid", "acids", "ester", "esters", "ether", "lactone", "lactam", "oxide", "anhydride",
    "glycoside", "glucoside", "alcohol", "aldehyde", "amide",
}  # fmt: skip
_JOIN = _CLASS | {"methyl", "ethyl"}
_NOT_IN_NAMES = re.compile(r"[<>^@]")  # markup and formula text
_ATOM_NUMBER = re.compile(r"[A-Z]-?\d{1,2}[a-z]?")  # "C-22", "H3": a position, not a compound
_SENTENCE_END = (".", "。")
MAX_ID_MENTIONS = 20_000  # " (<id>)" mentions read per paper; a paper has a few hundred
_STOP = {
    "compound", "compounds", "of", "and", "the", "for", "to", "in", "with", "by", "as", "that",
    "from", "was", "were", "is", "Figure", "Table",
}  # fmt: skip

T = TypeVar("T")
Box = tuple[str, tuple[int, int, int, int]]  # (compound ID, (x0, y0, x1, y1) page pixels)


def id_of(text: str) -> str | None:
    """The compound ID a text box holds, or None."""
    t = text.strip()
    m = _NUMBER.match(t) or _NAMED.search(t) or _LETTER.match(t)
    value = m.group(1) if m else None
    return None if value in ("0", "00") else value


def text_boxes(
    doc: dict, classify: Callable[[str], T | None]
) -> dict[int, list[tuple[T, tuple[int, int, int, int]]]]:
    """Per page (0-based, as Segment.page), the text boxes of a Docling document that `classify`
    gives a value for, with that value, in page pixels. The one place Docling's boxes (points,
    origin bottom left) become page pixels: compound IDs here, series labels in
    marcus.core.rgroup_series."""
    heights = {int(k): v["size"]["height"] for k, v in (doc.get("pages") or {}).items()}
    out: dict[int, list[tuple[T, tuple[int, int, int, int]]]] = defaultdict(list)
    for item in doc.get("texts") or []:
        if not isinstance(item, dict):
            continue
        value = classify(str(item.get("text") or ""))
        if value is None:
            continue
        for prov in item.get("prov") or []:
            if not prov.get("bbox"):
                continue  # a text without a box cannot be placed
            b, page = prov["bbox"], prov["page_no"]
            if b.get("coord_origin", "BOTTOMLEFT") == "BOTTOMLEFT":
                if page not in heights:
                    continue  # a page the document does not describe
                h = heights[page]
                x0, y0, x1, y1 = b["l"], h - b["t"], b["r"], h - b["b"]
            else:
                x0, y0, x1, y1 = b["l"], b["t"], b["r"], b["b"]
            box = tuple(round(v * SCALE) for v in (x0, y0, x1, y1))
            out[page - 1].append((value, box))
    return dict(out)


def id_boxes(doc: dict) -> dict[int, list[Box]]:
    """Per page (0-based, as Segment.page), the ID-like text boxes of a Docling document in page
    pixels."""
    return text_boxes(doc, id_of)


def _nearest(bbox: Sequence[int], boxes: list[Box], inside: float) -> str | None:
    """The nearest ID box at most BELOW_PX below the crop `bbox` (`inside` 0), or reaching up
    into its bottom `inside` share; centre x within the crop's width +- X_PAD_SHARE."""
    x0, y0, x1, y1 = bbox
    w, h = x1 - x0, y1 - y0
    found = []
    for value, (bx0, by0, bx1, by1) in boxes:
        cx, cy = (bx0 + bx1) / 2, (by0 + by1) / 2
        if not (x0 - X_PAD_SHARE * w <= cx <= x1 + X_PAD_SHARE * w):
            continue
        if cy < y1 - inside * h or by0 > y1 + BELOW_PX:
            continue
        found.append((max(0, by0 - y1) + abs(cx - (x0 + x1) / 2) * 0.2, value))
    return min(found)[1] if found else None


def _read(bbox: Sequence[int], boxes: list[Box]) -> tuple[str | None, int]:
    """Rule B of one crop: (ID, the pass that found it: 1 below the crop, 2 in its bottom
    band, 0 none)."""
    for how, inside in ((1, 0.0), (2, INSIDE_SHARE)):
        if (value := _nearest(bbox, boxes, inside)) is not None:
            return value, how
    return None, 0


def read_ids(bboxes: Sequence[Sequence[int]], boxes: list[Box]) -> list[str | None]:
    """Rule B for all crops of one page (page pixels), in their order, with two page rules
    against atom numbers (tester paper 2026-11-23: OCR missed the label, an atom number took
    its place, and a structure linked to the wrong compound):

    - a crop does not take an ID box whose centre lies in a drawing below it (that drawing's
      atom number): a crop that starts at or below the top of this crop's bottom band (crops
      may overlap a little);
    - an ID found in a crop's bottom band (pass 2) is dropped when another crop of the page
      has the same ID below it (pass 1): the printed label is that crop's.

    The same ID below two crops (two pictures of one compound) stays on both. One crop alone:
    rule B."""
    centres = [((b[0] + b[2]) / 2, (b[1] + b[3]) / 2) for _, b in boxes]
    found = []
    for i, (x0, y0, x1, y1) in enumerate(bboxes):
        pad, band_top = X_PAD_SHARE * (x1 - x0), y1 - INSIDE_SHARE * (y1 - y0)
        # the boxes rule B could take (both passes), then those not in a drawing below
        near = [
            (box, cx, cy)
            for box, (cx, cy) in zip(boxes, centres, strict=True)
            if x0 - pad <= cx <= x1 + pad and cy >= band_top and box[1][1] <= y1 + BELOW_PX
        ]
        below = [o for j, o in enumerate(bboxes) if j != i and o[1] >= band_top] if near else []
        own = [
            box
            for box, cx, cy in near
            if not any(o[0] <= cx <= o[2] and o[1] <= cy <= o[3] for o in below)
        ]
        found.append(_read((x0, y0, x1, y1), own))
    first = {value for value, how in found if how == 1}
    return [None if how == 2 and value in first else value for value, how in found]


def _tokens_before(text: str, lo: int, p: int) -> list[str]:
    """The space-separated tokens right before the mention at `p` (text[p] is its space),
    nearest first, at most MAX_NAME_TOKENS, none reaching back to `lo`. Two spaces end the
    walk (no name across them). Time linear in the length walked."""
    tokens: list[str] = []
    end = p
    while len(tokens) < MAX_NAME_TOKENS and end > lo:
        start = end
        while start > lo and not text[start - 1].isspace():
            start -= 1
        if start == end:
            break
        tokens.append(text[start:end])
        if start - 1 <= lo:
            break
        end = start - 1  # one space, then the token before
    return tokens


def _clean(token: str) -> str:
    """A token without the sentence's punctuation around it: leading quotes and commas, an
    opening bracket the token never closes, a trailing comma. Linear in the token (each
    bracket kind counted once): a PDF controls the text, "((((…" included."""
    unclosed = {o: token.count(o) - token.count(c) for o, c in _PAIRS.items()}
    i = 0
    while i < len(token):
        ch = token[i]
        if ch in _LEAD:
            i += 1
        elif ch in _PAIRS and unclosed[ch] > 0:
            unclosed[ch] -= 1
            i += 1
        else:
            break
    return token[i:].rstrip(_TRAIL)


def _no_sentence_word(token: str) -> bool:
    """A letter, no stop word, not the end of a sentence ("research."), no markup."""
    if not _ASCII_LETTER.search(token) or token in _STOP or token.lower() in _STOP:
        return False
    return not (token.endswith(_SENTENCE_END) or _NOT_IN_NAMES.search(token))


def _wordlike(token: str) -> bool:
    """A token that can be (part of) a name: _no_sentence_word, and not a bracketed aside
    ("(CT)", "C9-C10)"), not a group ("-OAc"), not an atom number ("C-22")."""
    if not _no_sentence_word(token) or token.startswith("-"):
        return False
    return not (_ATOM_NUMBER.fullmatch(token) or _aside(token)) and _balanced(token)


_LOCANTS = re.compile(r"[\d,′'″()\[\]αβ+\-]+-")  # "2,6-", "3′,5′-", "(2S)-"
# a hyphen at a line end after these is the name's own ("tert- butyl"), as after one letter
# ("N- methyl"); after any other letters it is the PDF's word break ("genis- tein")
_PREFIXES = {"tert", "sec", "cis", "trans", "endo", "exo", "syn", "anti", "meso", "erythro", "threo"}
_LETTERS_AT_END = re.compile(r"[A-Za-z]+$")


def _name_piece(token: str) -> bool:
    """A piece a name may start with before a hyphen at a line end: locants only ("2,6-") or
    letters that are no sentence word ("N-(2-hydroxy-", unbalanced is fine here)."""
    return bool(_LOCANTS.fullmatch(token)) or _no_sentence_word(token)


def _joined(before: str, after: str) -> str:
    """Two pieces of a name broken at a line end. A hyphen between two lowercase letters is
    the PDF's word break and goes ("2-hydroxy- ethyl" -> "2-hydroxyethyl", "genis- tein" ->
    "genistein"), unless it follows one letter or a prefix that takes one ("N-", "tert-"); one
    beside a capital is the name's own ("HO- THF", "retro- SNF4435D")."""
    if before.endswith("-") and after[:1].islower():
        run = _LETTERS_AT_END.search(before[:-1])
        word = run.group() if run else ""
        if len(word) > 1 and word.islower() and word not in _PREFIXES:
            return before[:-1] + after
    return before + after


def _balanced(token: str) -> bool:
    return all(token.count(o) == token.count(c) for o, c in _PAIRS.items())


def _aside(token: str) -> bool:
    """A bracketed group with at most a short tail: "(CT)", "(R2)n", "(OC2C)2" (a formula
    or an abbreviation), not "(+)-catechin" or "(R)-3-methylheptanoic acid"."""
    if token[:1] not in _PAIRS:
        return False
    depth = 0
    for i, ch in enumerate(token):
        depth += ch in _PAIRS
        depth -= ch in _PAIRS.values()
        if depth == 0:
            return len(token) - i - 1 < 3
    return False


def name_before(text: str, lo: int, p: int) -> str | None:
    """The compound name written right before the ID mention at `p`, or None."""
    tokens = _tokens_before(text, lo, p)
    if not tokens:
        return None
    # One walk back over the pieces of a name the PDF broke: while the brackets do not balance
    # ("1,2- dihydropyridin-3-yl)acetamide"), or the piece before ends in a hyphen at a line
    # end ("3′,5′- diprenylisoflavone", "2,6- dimethoxyphenol", "N-(2-hydroxy- ethyl)-4-
    # methylbenzamide": both kinds in one name).
    last, used = _clean(tokens[0]), 1
    while used < len(tokens):
        if _balanced(last) and not tokens[used].endswith("-"):
            break  # the common case: no cleaning of a token that is not taken
        before = _clean(tokens[used])
        if _balanced(last) and not _name_piece(before):
            break
        last, used = _joined(before, last), used + 1
    words = [last]
    if _SUFFIX.fullmatch(words[0]):  # "salsubstolin A": the suffix needs its word
        if used == len(tokens) or not _wordlike(head := _clean(tokens[used])):
            return None
        words.insert(0, head)
        used += 1
    joins = _CLASS  # the last word must be a class word to take the one before it
    while used < len(tokens) and words[0].lower() in joins:
        joins = _JOIN
        before = tokens[used]
        if before[-1:] in ".;:," or not _wordlike(head := _clean(before)):
            break
        words.insert(0, head)
        used += 1
    if not _wordlike(words[0]):
        return None
    name = " ".join(words)
    return name if len(name) >= 4 else None


def names(doc: dict) -> dict[str, str]:
    """Compound ID -> the name the text writes most often before "(<id>)"."""
    text = " ".join(str(t.get("text", "")) for t in doc.get("texts") or [] if isinstance(t, dict))
    found: dict[str, Counter] = defaultdict(Counter)
    lo = 0  # a name never reaches back over the mention before it
    for i, m in enumerate(_ID_MENTION.finditer(text)):
        if i == MAX_ID_MENTIONS:
            break
        p, lo_here, lo = m.start(), lo, m.end()
        if name := name_before(text, lo_here, p):
            found[m.group(1)][name] += 1
    return {cid: _most_written(counts) for cid, counts in found.items()}


def _most_written(counts: Counter) -> str:
    """The name written most often; spellings that differ only in hyphens count as one, written
    with the most hyphens (Docling drops one: "8prenyldaidzein" for 8-prenyldaidzein; a word
    break's hyphen never gets here, _joined drops it)."""
    groups: dict[str, list[str]] = defaultdict(list)
    for name in counts:
        groups[name.replace("-", "").lower()].append(name)
    best = max(groups.values(), key=lambda g: sum(counts[n] for n in g))
    return max(best, key=lambda n: (n.count("-"), counts[n]))


def figure_labels(doc: dict) -> tuple[dict[int, list[Box]], dict[str, str]]:
    """(id_boxes, names) of a Docling document: all a paper's cards need from its text."""
    return id_boxes(doc), names(doc)


def labels_from_file(path) -> tuple[dict[int, list[Box]], dict[str, str]]:
    """figure_labels of a paper's text file (a blocking read, under marcus.core.annotation's size
    cap); empty without a file, or for one that cannot be used. Run in marcus.api.chempool."""
    from pathlib import Path

    from marcus.core import annotation
    from marcus.core.page_text import UNUSABLE_TEXT

    try:
        doc = annotation.read_document(Path(path))
        return figure_labels(doc) if isinstance(doc, dict) else ({}, {})
    except UNUSABLE_TEXT:
        return {}, {}
