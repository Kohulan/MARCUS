// What "Send N to COCONUT" hands the submit form. Pure, so the rules are pinned by tests.
import { api } from "../api/client";
import type { AnnotationOut, RgroupList, SegmentOut } from "../api/types";
import { joinList } from "../coconut/coconutApi";
import { hasDummyAtom, type HeldStructure } from "../coconut/held";
import { builtRow, drawingUrl, structureStart } from "../coconut/start";
import type { OrganismDraft, SubmitStructure } from "../coconut/types";
import { hasDrawing, shownPrediction, shownStructure } from "./cardState";
import { duplicatesOf } from "./duplicates";
import { chosenMember, listedSegments, repeatsOf, tagNumbers } from "./mainFigure";
import { extractionFor, UNLABELLED } from "./rgroups";

/** The structures to send, and the accepted ones left out because they have R-groups. */
export type CoconutList = { send: SubmitStructure[]; held: HeldStructure[] };

/**
 * The accepted structures that have a structure (the rule of bulk Accept: `hasDrawing`), in
 * the workspace's order. `segments` is the whole paper in that order, so `n` is numbered before
 * any filter and matches the `[nn]` tag; repeats of main-figure structures are left out and
 * not numbered (listedSegments), as in the review rows. The SMILES is the curated one, else
 * the shown prediction's; a curation with a molfile and no SMILES has no SMILES to send and is
 * left out (the prediction would be another structure).
 *
 * A structure that still has R-group placeholders stands for several compounds: it is never
 * sent (owner decision), but listed in `held` so the form says which and why. The curator may
 * still accept it in MARCUS.
 */
/**
 * The shown structure of `s`, and the R-group labels that hold it back (empty: it can be sent).
 * Held for any placeholder atom: the server's word (whatever labels the page shows), or a
 * dummy atom without labels (a curation not yet answered by the server).
 */
export function heldLabels(
  s: SegmentOut,
  paperEngine: string,
): { smiles: string | null; labels: string[] } {
  const { smiles, rgroups, placeholder } = shownStructure(s, paperEngine);
  const isHeld = placeholder || (smiles !== null && hasDummyAtom(smiles));
  return { smiles, labels: rgroups.length > 0 || !isHeld ? rgroups : [UNLABELLED] };
}

/**
 * Each structure to send starts with the side form's values (coconut/start): its name and, when
 * MARCUS built it, its scaffold and row from `rgroups` (the paper's R-group readings), and the
 * drawing of the structure that is sent.
 */
export function coconutStructures(
  segments: SegmentOut[],
  paperEngine: string,
  rgroups?: RgroupList,
): CoconutList {
  const send: SubmitStructure[] = [];
  const held: HeldStructure[] = [];
  // A main structure and its repeats are one compound: sent once, when any member is accepted,
  // with an accepted member's structure (chosenMember), under the main card's tag.
  const groups = repeatsOf(segments);
  const listed = listedSegments(segments);
  const nOf = tagNumbers(listed, segments);
  const dups = duplicatesOf(listed, nOf);
  const byId = new Map(segments.map((s) => [s.id, s]));
  listed.forEach((main) => {
    const n = nOf.get(main.id)!;
    const s = chosenMember(main, groups.get(main.id) ?? []);
    if (s.curation?.status !== "accepted" || !hasDrawing(s)) return;
    const { smiles, labels } = heldLabels(s, paperEngine);
    if (labels.length > 0) {
      held.push({ segmentId: main.id, n, rgroups: labels });
      return;
    }
    if (!smiles) return;
    const scaffold = s.built_from ? byId.get(s.built_from) : undefined;
    const built = scaffold && nOf.has(scaffold.id) ? { segmentId: scaffold.id, n: nOf.get(scaffold.id)! } : null;
    const extraction = scaffold
      ? extractionFor(rgroups, shownPrediction(scaffold, paperEngine)?.id)
      : undefined;
    const start = structureStart(s, built, built ? builtRow(extraction, s) : null);
    // a repeat without a name of its own takes the main card's
    const name = start.name || structureStart(main, null, null).name;
    send.push({
      segmentId: main.id,
      n,
      smiles,
      name,
      structuralComments: start.structuralComments,
      drawing: drawingUrl(s),
      compound_id: s.compound_id ?? main.compound_id ?? null,
      cropUrl: api.segmentImageUrl(s.id, s.bbox),
      sameAs: dups.get(main.id) ?? [],
      inchikey: s.inchikey ?? null,
      natural: s.natural ?? null,
    });
  });
  return { send, held };
}

/**
 * The form's starting title. v1: `MARCUS_Submission <first author> <year>` from the DOI's
 * metadata. Only the known parts are kept.
 */
export function submissionTitle(meta: {
  firstAuthor?: string | null;
  year?: number | null;
}): string {
  const author = meta.firstAuthor?.trim();
  return ["MARCUS_Submission", author, meta.year ?? undefined]
    .filter((part) => part !== undefined && part !== "")
    .join(" ");
}

/**
 * The organisms the COCONUT forms offer as suggestions (owner, 2026-11-30: the forms start with
 * an empty organism and the curator picks; the model reads only the title, abstract and
 * introduction, so a filled-in organism could be wrong for every compound), and what they are.
 */
export type CoconutStart = { suggestions: OrganismDraft[]; note: string | undefined };

/** The annotation field values a suggestion may carry: the curator's, else those in the text. */
function trusted(annotation: AnnotationOut, field: string): string[] {
  const values = annotation.values?.[field] ?? [];
  if (annotation.curated !== null) return values; // the curator's own word
  const where = annotation.positions?.[field] ?? {};
  return values.filter((v) => (where[v]?.length ?? 0) > 0);
}

/**
 * One suggestion per organism the annotation names (case-insensitive duplicates once), with
 * the parts and the first place: the curator's (a curated annotation), else only those the
 * paper's text holds. COCONUT has no kingdom field, so the kingdom is not offered.
 */
export function coconutStart(annotation: AnnotationOut | undefined): CoconutStart {
  if (!annotation?.values) return { suggestions: [], note: undefined };
  const seen = new Set<string>();
  const names = (annotation.values["organism_or_species"] ?? []).filter((name) => {
    const key = name.trim().toLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const parts = joinList(trusted(annotation, "organism_part"));
  const location = trusted(annotation, "geo_location")[0] ?? "";
  const suggestions = names.map((name) => ({ name: name.trim(), parts, location, ecosystems: "" }));
  const note =
    suggestions.length === 0
      ? undefined
      : annotation.curated !== null
        ? "From your annotation"
        : "Model suggestions";
  return { suggestions, note };
}
