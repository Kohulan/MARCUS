// The same-structure warning (curator test 2026-11-30): cards of one paper whose structures are
// the same molecule (the same full InChIKey, SegmentOut.inchikey) name each other ("Same as
// [nn]"). Repeats of a main-figure structure have no card (listedSegments), and children built
// from one scaffold are its rows, not duplicates.
import type { SegmentOut } from "../api/types";
import { structureTag } from "../ui/tag";

/** Segment id -> the [nn] numbers of the other cards with its InChIKey (ascending). */
export function duplicatesOf(
  listed: SegmentOut[],
  nOf: Map<string, number>,
): Map<string, number[]> {
  const byKey = new Map<string, SegmentOut[]>();
  for (const s of listed) {
    if (!s.inchikey) continue;
    const group = byKey.get(s.inchikey);
    if (group) group.push(s);
    else byKey.set(s.inchikey, [s]);
  }
  const out = new Map<string, number[]>();
  for (const group of byKey.values()) {
    if (group.length < 2) continue;
    for (const s of group) {
      const others = group
        .filter(
          (o) =>
            o.id !== s.id && !(s.built_from && o.built_from === s.built_from),
        )
        .map((o) => nOf.get(o.id))
        .filter((n): n is number => n !== undefined)
        .sort((a, b) => a - b);
      if (others.length > 0) out.set(s.id, others);
    }
  }
  return out;
}

/** "Same as [03]" / "Same as [03], [07]". */
export function sameAsText(numbers: number[]): string {
  return `Same as ${numbers.map(structureTag).join(", ")}`;
}
