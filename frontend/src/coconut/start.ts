// The starting values of one structure's COCONUT fields: one rule for the batch form ("Send N
// to COCONUT") and the side form (Accept in the Paper view and on the pick page), so both
// start a structure with the same name, structural comment and drawing. Pure.
import { api } from "../api/client";
import { depictionKey } from "../api/depictionKey";
import type { RgroupExtractionOut, RgroupRow, SegmentOut } from "../api/types";
import { builtFromText } from "../workspace/built";
import { hasDrawing } from "../workspace/cardState";
import type { StructureFields } from "./types";

/** A built structure's scaffold (Markush Phase 3): its id and tag number. */
export type BuiltFrom = { segmentId: string; n: number };

/** The compound's name as the paper prints it, else "Compound <ID>", else "". */
export function startName(segment: SegmentOut): string {
  const name = segment.compound_name?.trim();
  if (name) return name;
  const id = segment.compound_id?.trim();
  return id ? `Compound ${id}` : "";
}

/** "Built from [01]: R1 = OMe, R2 = H (row 20a)"; "" without a scaffold. */
export function structuralComment(built: BuiltFrom | null, row: RgroupRow | null): string {
  if (!built) return "";
  const head = builtFromText(built.n);
  if (!row) return head;
  const groups = Object.entries(row.groups)
    .filter(([, v]) => v)
    .map(([k, v]) => `${k} = ${v}`)
    .join(", ");
  return `${head}: ${groups} (row ${row.compound})`;
}

/** The scaffold reading's row of a built structure (matched by its compound ID); null if none. */
export function builtRow(
  extraction: RgroupExtractionOut | undefined,
  segment: SegmentOut,
): RgroupRow | null {
  if (!segment.compound_id) return null;
  return extraction?.rows?.find((r) => r.compound === segment.compound_id) ?? null;
}

/** A structure's starting fields: its name, and where it was built from. */
export function structureStart(
  segment: SegmentOut,
  built: BuiltFrom | null,
  row: RgroupRow | null,
): StructureFields {
  return { name: startName(segment), structuralComments: structuralComment(built, row) };
}

/** The URL of the segment's drawing, as its card draws it; null when it has none. */
export function drawingUrl(segment: SegmentOut): string | null {
  return hasDrawing(segment) ? api.depictionUrl(segment.id, depictionKey(segment)) : null;
}
