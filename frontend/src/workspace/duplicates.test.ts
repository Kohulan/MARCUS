// Curator test 2026-11-30: a structure that is the same molecule (same InChIKey) as another
// card of the paper says "Same as [nn]".
import { describe, expect, it } from "vitest";
import type { SegmentOut } from "../api/types";
import { duplicatesOf } from "./duplicates";

function seg(id: string, over: Partial<SegmentOut> = {}): SegmentOut {
  return {
    id,
    page: 0,
    idx: 0,
    bbox: [0, 0, 1, 1],
    curation: null,
    predictions: [],
    ...over,
  } as SegmentOut;
}
const numbers = (list: SegmentOut[]) =>
  new Map(list.map((s, i) => [s.id, i + 1]));

describe("duplicatesOf", () => {
  it("two cards with one InChIKey name each other", () => {
    const list = [
      seg("a", { inchikey: "K" }),
      seg("b", { inchikey: "L" }),
      seg("c", { inchikey: "K" }),
    ];
    const out = duplicatesOf(list, numbers(list));
    expect(out.get("a")).toEqual([3]);
    expect(out.get("c")).toEqual([1]);
    expect(out.has("b")).toBe(false);
  });

  it("three of one key: each names the two others, in number order", () => {
    const list = [
      seg("a", { inchikey: "K" }),
      seg("b", { inchikey: "K" }),
      seg("c", { inchikey: "K" }),
    ];
    expect(duplicatesOf(list, numbers(list)).get("b")).toEqual([1, 3]);
  });

  it("children built from one scaffold are no duplicates of each other", () => {
    const list = [
      seg("s"),
      seg("x", { inchikey: "K", built_from: "s" }),
      seg("y", { inchikey: "K", built_from: "s" }),
    ];
    expect(duplicatesOf(list, numbers(list)).size).toBe(0);
  });

  it("a built child and a drawn card of one molecule are", () => {
    const list = [
      seg("s"),
      seg("x", { inchikey: "K", built_from: "s" }),
      seg("d", { inchikey: "K" }),
    ];
    expect(duplicatesOf(list, numbers(list)).get("d")).toEqual([2]);
  });

  it("no key, no duplicate", () => {
    const list = [
      seg("a", { inchikey: null }),
      seg("b", { inchikey: null }),
      seg("c"),
    ];
    expect(duplicatesOf(list, numbers(list)).size).toBe(0);
  });
});
