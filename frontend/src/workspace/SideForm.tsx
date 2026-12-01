// The COCONUT side form of one structure (owner decisions 2026-11-25 and 2026-11-26): opened by
// Accept in the Paper view and on the pick page; its scaffold row when it was built (Markush
// Phase 3), the paper's organisms from the annotation.
import { createContext, useContext } from "react";
import CoconutSidePanel from "../coconut/CoconutSidePanel";
import type { SideDraft } from "../coconut/sideForm";
import { builtRow } from "../coconut/start";
import { shownPrediction } from "./cardState";
import { coconutStart } from "./coconutList";
import { annotationBusy, useAnnotation } from "./useAnnotation";
import type { ReviewRow } from "./useReviewRows";
import { useRgroupReading } from "./useRgroupRows";
import type { Workspace } from "./useWorkspace";

/**
 * What was typed in each structure's side form while the paper is open (by segment id): a form
 * closed and opened again (the card's COCONUT button) shows it as it was left. The workspace
 * holds one map for the Paper view and the pick page.
 */
export const SideDrafts = createContext<Map<string, SideDraft> | null>(null);

/** The side form of one structure; its scaffold row when it was built (Markush Phase 3). */
export default function SideForm({
  ws,
  rows,
  segmentId,
  onClose,
}: {
  ws: Workspace;
  rows: ReviewRow[];
  segmentId: string;
  onClose: () => void;
}) {
  const paper = ws.paper!;
  const drafts = useContext(SideDrafts);
  const annotation = useAnnotation(paper.id).data;
  const segment = ws.segments.find((s) => s.id === segmentId);
  const row = rows.find((r) => r.segmentId === segmentId);
  const built = row?.builtFrom ?? null;
  const scaffold = built ? ws.segments.find((s) => s.id === built.segmentId) : undefined;
  const reading = useRgroupReading(scaffold ? shownPrediction(scaffold, paper.engine)?.id : undefined);
  if (!segment || !row) return null;
  const rgroupRow = built ? builtRow(reading.extraction, segment) : null;
  return (
    <CoconutSidePanel
      paper={paper}
      segment={segment}
      n={row.n}
      start={coconutStart(annotation)}
      built={built}
      row={rgroupRow}
      annotating={annotationBusy(annotation)}
      draft={drafts?.get(segmentId)}
      onDraft={(draft) => {
        if (draft) drafts?.set(segmentId, draft);
        else drafts?.delete(segmentId);
      }}
      onClose={onClose}
    />
  );
}
