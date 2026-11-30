import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { DoclingDoc } from "../api/types";
import { doclingBlocks, joinAccents, shownOffset, type TextBlock } from "./doclingText";

/**
 * The parity fixture shared with the backend (backend-v2 tests/core/test_annotation.py): the
 * same document must give the same blocks here and in marcus.core.annotation.docling_blocks,
 * whose positions the annotation marks use (review A-M4).
 */
const PARITY = JSON.parse(
  // vitest runs in frontend-v2/ (as the e2e specs that read backend-v2 files)
  readFileSync(resolve("../backend-v2/tests/fixtures/docling_parity.json"), "utf8"),
) as { doc: DoclingDoc; blocks: TextBlock[] };

const text = (i: number, label: string, value: string) => ({
  self_ref: `#/texts/${i}`,
  label,
  text: value,
});

/** The blocks without where their shown text left Docling's characters out. */
const plain = (blocks: { kind: string; text: string }[]) => blocks.map(({ kind, text }) => ({ kind, text }));

/** A block's text with the spaces joinAccents left out put back (they are all spaces). */
function withRemoved(b: { text: string; removed: number[] }): string {
  let text = b.text;
  for (const at of b.removed) text = `${text.slice(0, at)} ${text.slice(at)}`;
  return text;
}

describe("doclingBlocks", () => {
  it("keeps body order through a group and maps section_header to a heading", () => {
    const doc: DoclingDoc = {
      body: {
        children: [
          { $ref: "#/texts/3" },
          { $ref: "#/groups/0" },
          { $ref: "#/tables/0" },
          { $ref: "#/texts/0" },
          { $ref: "#/pictures/0" },
        ],
      },
      texts: [
        text(0, "text", "Last paragraph."),
        text(1, "list_item", "First item."),
        text(2, "list_item", "Second item."),
        text(3, "section_header", "Results"),
      ],
      groups: [{ self_ref: "#/groups/0", children: [{ $ref: "#/texts/1" }, { $ref: "#/texts/2" }] }],
    };
    expect(plain(doclingBlocks(doc))).toEqual([
      { kind: "heading", text: "Results" },
      { kind: "paragraph", text: "First item." },
      { kind: "paragraph", text: "Second item." },
      { kind: "paragraph", text: "Last paragraph." },
    ]);
  });

  it("maps title to a heading and every other text label to a paragraph", () => {
    const doc: DoclingDoc = {
      body: { children: [{ $ref: "#/texts/0" }, { $ref: "#/texts/1" }, { $ref: "#/texts/2" }] },
      texts: [text(0, "title", "Alkaloids"), text(1, "caption", "Figure 1."), text(2, "footnote", "a")],
    };
    expect(doclingBlocks(doc).map((b) => b.kind)).toEqual(["heading", "paragraph", "paragraph"]);
  });

  it("uses texts in array order without a body", () => {
    const doc: DoclingDoc = {
      texts: [text(0, "section_header", "Intro"), text(1, "text", "Body.")],
    };
    expect(plain(doclingBlocks(doc))).toEqual([
      { kind: "heading", text: "Intro" },
      { kind: "paragraph", text: "Body." },
    ]);
  });

  it("skips refs that point nowhere, blank text and a group that contains itself", () => {
    const doc: DoclingDoc = {
      body: {
        children: [
          { $ref: "#/texts/9" },
          { $ref: "#/groups/0" },
          { $ref: "#/texts/1" },
          { $ref: "nonsense" },
        ],
      },
      texts: [text(0, "text", "Kept."), text(1, "text", "   ")],
      groups: [{ self_ref: "#/groups/0", children: [{ $ref: "#/groups/0" }, { $ref: "#/texts/0" }] }],
    };
    expect(plain(doclingBlocks(doc))).toEqual([{ kind: "paragraph", text: "Kept." }]);
  });

  it("walks a text item's own children: nested list items under a list_item", () => {
    const doc: DoclingDoc = {
      body: { children: [{ $ref: "#/groups/0" }, { $ref: "#/texts/4" }] },
      texts: [
        { ...text(0, "list_item", "Outer."), children: [{ $ref: "#/groups/1" }] },
        text(1, "list_item", "Inner one."),
        { ...text(2, "list_item", "Inner two."), children: [{ $ref: "#/texts/2" }] },
        text(3, "list_item", "Outer two."),
        text(4, "text", "After."),
      ],
      groups: [
        { self_ref: "#/groups/0", children: [{ $ref: "#/texts/0" }, { $ref: "#/texts/3" }] },
        { self_ref: "#/groups/1", children: [{ $ref: "#/texts/1" }, { $ref: "#/texts/2" }] },
      ],
    };
    expect(doclingBlocks(doc).map((b) => b.text)).toEqual([
      "Outer.",
      "Inner one.",
      "Inner two.",
      "Outer two.",
      "After.",
    ]);
  });

  it("returns plain strings: markup in the text stays text", () => {
    const hostile = "<img src=x onerror=window.__xss=1>";
    const doc: DoclingDoc = { texts: [text(0, "text", hostile)] };
    expect(plain(doclingBlocks(doc))).toEqual([{ kind: "paragraph", text: hostile }]);
  });
});

describe("doclingBlocks parity with the backend", () => {
  it("gives the shared fixture's blocks", () => {
    expect(PARITY.blocks.length).toBeGreaterThan(5);
    // the shown text leaves Docling's spaces inside accented words out (joinAccents): put back,
    // it is the backend's block text, whose positions the marks use
    const blocks = doclingBlocks(PARITY.doc);
    expect(blocks.map((b) => ({ kind: b.kind, text: withRemoved(b) }))).toEqual(PARITY.blocks);
  });
});

describe("joinAccents (Docling's spaces inside accented words, curator test 2026-11-30)", () => {
  it("joins the word Docling split after a combining mark; keeps a space before a non-letter", () => {
    const docling = "Kai Lü ersen, Institut fü r Chemie; IR (ATR) ν̃ 3320 cm";
    const { text, removed } = joinAccents(docling);
    expect(text).toBe("Kai Lüersen, Institut für Chemie; IR (ATR) ν̃ 3320 cm");
    expect(removed).toEqual([7, 27]);
  });

  it("moves an offset of Docling's text to the shown text", () => {
    const removed = [7, 27];
    expect(shownOffset(removed, 4)).toBe(4); // before the first space
    expect(shownOffset(removed, 8)).toBe(7); // after it
    expect(shownOffset(removed, 40)).toBe(38); // after both
  });

  it("leaves text without such spaces as it is", () => {
    expect(joinAccents("Lüersen (precomposed)")).toEqual({ text: "Lüersen (precomposed)", removed: [] });
  });
});
