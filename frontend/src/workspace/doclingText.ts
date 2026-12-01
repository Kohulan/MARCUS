// The paper's text as the Paper view shows it: Docling's document (GET /papers/{id}/text)
// flattened to headings and paragraphs, in reading order. Plain strings only: the view
// renders them as React text nodes, never as HTML.
import { isPaperBusy, isStepActive } from "../api/status";
import type { DoclingDoc, StepOut } from "../api/types";
import { newestFirst } from "./pageFailures";

/** The paper's newest docling step. */
export const newestDocling = (steps: StepOut[]): StepOut | undefined =>
  newestFirst(steps.filter((s) => s.kind === "docling"))[0];

/**
 * Whether GET /papers/{id}/text may be asked for: the steps are known (`known`), and the
 * newest docling step is done, or the paper has none and is not being worked on (the server
 * answers 404 if it has no text). A failed docling step has no text to ask for.
 */
export function textAskable(steps: StepOut[], known: boolean, paperStatus: string): boolean {
  if (!known) return false;
  const docling = newestDocling(steps);
  if (docling === undefined) return !isPaperBusy(paperStatus);
  return docling.status !== "failed" && !isStepActive(docling.status);
}

/**
 * `removed`: the indices of the original text (what the server's annotation positions count
 * in) that the shown `text` leaves out (joinAccents), ascending; [] for none.
 */
export type TextBlock = { kind: "heading" | "paragraph"; text: string; removed: number[] };

// Docling writes a letter with an accent as the letter, its combining mark and a space, inside
// the word ("Lu\u0308 ersen" for Lüersen, "fu\u0308 r" for für; curator test 2026-11-30). The
// space before a lowercase letter goes (the word goes on); one before anything else stays
// ("ν̃ 3320", a wavenumber).
const ACCENT_SPACE = /\p{L}\p{M}+ (?=\p{Ll})/gu;

/** The text without Docling's spaces inside accented words, and where they were. */
export function joinAccents(text: string): { text: string; removed: number[] } {
  const removed: number[] = [];
  for (const m of text.matchAll(ACCENT_SPACE)) removed.push(m.index + m[0].length - 1);
  if (removed.length === 0) return { text, removed };
  let out = "";
  let from = 0;
  for (const at of removed) {
    out += text.slice(from, at);
    from = at + 1;
  }
  return { text: out + text.slice(from), removed };
}

/** An offset into the original text, moved to the shown text (`removed`: joinAccents). */
export function shownOffset(removed: readonly number[], offset: number): number {
  let before = 0;
  while (before < removed.length && removed[before]! < offset) before++;
  return offset - before;
}

type Ref = { $ref: string };

const HEADINGS = new Set(["title", "section_header"]);
const REF = /^#\/(texts|groups)\/(\d+)$/;

function block(item: { text: string; label: string } | undefined): TextBlock | null {
  if (!item || typeof item.text !== "string" || item.text.trim() === "") return null;
  return { kind: HEADINGS.has(item.label) ? "heading" : "paragraph", ...joinAccents(item.text) };
}

/**
 * Walks `body.children` in order: `#/texts/<i>` is `texts[i]` followed by its own `children`
 * (nested list items under a list_item), `#/groups/<i>` is walked in turn (lists, inline
 * groups); tables, pictures and refs that point nowhere are skipped.
 * `title` and `section_header` are headings, every other text label is a paragraph.
 * Without a `body`, the texts in array order.
 */
export function doclingBlocks(doc: DoclingDoc): TextBlock[] {
  const texts = Array.isArray(doc.texts) ? doc.texts : [];
  if (!doc.body || !Array.isArray(doc.body.children)) {
    return texts.map(block).filter((b): b is TextBlock => b !== null);
  }
  const groups = Array.isArray(doc.groups) ? doc.groups : [];
  const out: TextBlock[] = [];
  const walking = new Set<string>(); // a malformed item that contains itself ends here

  const walk = (children: Ref[]) => {
    for (const child of children) {
      const m = REF.exec(child?.$ref ?? "");
      if (!m || walking.has(m[0])) continue;
      const i = Number(m[2]);
      const item = m[1] === "texts" ? texts[i] : groups[i];
      if (m[1] === "texts") {
        const b = block(texts[i]);
        if (b) out.push(b);
      }
      if (Array.isArray(item?.children)) {
        walking.add(m[0]);
        walk(item.children);
        walking.delete(m[0]);
      }
    }
  };
  walk(doc.body.children);
  return out;
}
