import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { ApiError, api, errorText } from "../api/client";
import { keys, refreshPaper, useQueue, useSteps } from "../api/queries";
import { reasonText } from "../api/reasons";
import { isPaperBusy } from "../api/status";
import type { PaperDetail, StepOut } from "../api/types";
import type { useLiveEvents } from "../api/useLiveEvents";
import { GlassButton } from "../ui/GlassButton";
import ReadingProgress, { useShownProgress } from "../ui/ReadingProgress";
import StateBadge, { ItemState } from "../ui/StateBadge";
import { useToast } from "../ui/Toasts";
import { checkFailure as checkFailureOf, pageFailures, pageSteps } from "./pageFailures";
import { progressOf, readCounts } from "./readingProgress";
import "./workspace.css";

/** "About 3 min in the queue" (whole minutes, rounded up); under 60 s "Less than a minute". */
function queueText(seconds: number): string {
  if (seconds < 60) return "Less than a minute";
  return `About ${Math.ceil(seconds / 60)} min in the queue`;
}

type Props = {
  paper: PaperDetail;
  steps: StepOut[];
  live: ReturnType<typeof useLiveEvents>;
};

/** The paper's state (Done, Reading…, Failed, Choose), at the end of the counts row. */
export function PaperState({ paper }: { paper: PaperDetail }) {
  return (
    <span className="ws-state">
      <ItemState
        status={paper.status}
        notRead={paper.ocsr_mode === "off"}
        choose={paper.ocsr_mode === "ask"}
      />
    </span>
  );
}

/**
 * The status bar both views share, when it has something to say: the reading progress bar
 * (its stages, and its place in the queue until the read starts; or the one line of a PDF
 * that could not be read), the live note, then one hatched line per failed page with its
 * reason and a retry. The paper's state word is PaperState, in the counts row.
 */
export default function StatusBar({ paper, steps, live }: Props) {
  const client = useQueryClient();
  const toast = useToast();
  const waiting = isPaperBusy(paper.status);
  const queue = useQueue(waiting);
  const mine = waiting ? queue.data?.papers.find((p) => p.id === paper.id) : undefined;
  // Pages whose Retry is held: 0 while the request runs; after a 202, the time it was
  // accepted, until a steps refresh newer than that lands (the line then says "retrying…",
  // or offers Retry again). So a second press cannot meet "Page is still running".
  const [held, setHeld] = useState<ReadonlyMap<number, number>>(new Map());
  const stepsAt = useSteps(paper.id).dataUpdatedAt;
  // Once per steps change, not on every workspace render (each ← / → in focus mode is one).
  const failedPages = useMemo(() => pageFailures(steps), [steps]);
  const checkFailure = useMemo(() => checkFailureOf(steps), [steps]);
  const { status, pages, ocsr_mode: ocsrMode } = paper;
  const counts = useMemo(
    () => readCounts({ status, pages, ocsr_mode: ocsrMode }, steps),
    [status, pages, ocsrMode, steps],
  );
  const reading = useMemo(
    () => (checkFailure === null ? progressOf({ status, pages, ocsr_mode: ocsrMode, ...counts }) : null),
    [checkFailure, status, pages, ocsrMode, counts],
  );
  // A paper read while it is open ends on a full bar; one opened done shows only its badge.
  const shown = useShownProgress(reading, { keepDone: true });
  // The wait in the queues (PDF check, segmentation, OCSR) for as long as the paper is in them:
  // the line while nothing has started, then beside the stages when it is a minute or more.
  const queueNote =
    mine && (reading?.stage === "waiting" || mine.estimate_s >= 60) ? queueText(mine.estimate_s) : null;

  useEffect(() => {
    setHeld((m) => {
      const keep = [...m].filter(([, at]) => at === 0 || at >= stepsAt);
      return keep.length === m.size ? m : new Map(keep);
    });
  }, [stepsAt]);

  const release = (page0: number) =>
    setHeld((m) => {
      const next = new Map(m);
      next.delete(page0);
      return next;
    });

  async function retry(page0: number) {
    setHeld((m) => new Map(m).set(page0, 0));
    try {
      // pick mode: a page whose segmentation failed is segmented again (a re-render would wait)
      const newest = pageSteps(steps).get(page0)?.[0];
      if (paper.ocsr_mode === "pick" && newest?.kind === "segment_page") {
        await api.segmentPage(paper.id, page0);
      } else {
        await api.retryPage(paper.id, page0);
      }
      setHeld((m) => new Map(m).set(page0, Date.now()));
      live.reconnect(); // a finished paper's stream has ended; the retry reopens it
      refreshPaper(client, paper.id);
    } catch (error) {
      release(page0);
      if (error instanceof ApiError && error.status === 404) {
        // the paper was deleted (or expired) meanwhile: reading it again shows the gone page
        void client.invalidateQueries({ queryKey: keys.paper(paper.id) });
        return;
      }
      // the 409 details ("Page has not failed", "Page is still running", "No retries left
      // for this page") are written for people
      toast(errorText(error), "error");
    }
  }

  // The paper's state sits in the counts row (PaperState); the line only when it has
  // something to say: a problem, the reading progress, paused live updates (layout review
  // 2026-11-30: a band holding only "Done" pushed the cards down). With nothing to say the
  // bar has no rule and is no landmark; its live region stays, so a page that fails later is
  // still announced.
  const line = checkFailure !== null || shown !== null || live.mode === "polling";
  const quiet = !line && failedPages.length === 0;
  return (
    <section
      className={quiet ? "ws-status ws-status--quiet" : "ws-status"}
      aria-label={quiet ? undefined : "Status"}
    >
      {line && (
      <div className="ws-status__line">
        {checkFailure !== null && (
          <p className="ws-status__cell ws-status__problem hatch">
            {`This PDF could not be read: ${checkFailure}`}
          </p>
        )}
        {shown !== null && (
          <div className="ws-status__cell ws-status__progress">
            <ReadingProgress
              progress={shown}
              label="Reading progress"
              queueNote={queueNote}
              announce
            />
          </div>
        )}
        {live.mode === "polling" && (
          <span className="ws-status__cell ws-status__live">
            Live updates paused, checking every 2 s
          </span>
        )}
      </div>
      )}
      {/* Always in the page, so a page that fails while the paper is open is announced. */}
      <div role="status" aria-live="polite" aria-atomic="false" aria-label="Failed pages">
        {failedPages.length > 0 && (
          <ul className="ws-status__failures">
            {failedPages.map((f) =>
              f.retrying ? (
                <li key={f.page0} className="ws-fail ws-fail--retrying">
                  <StateBadge state="reading" />
                  <p className="ws-fail__text">{`Page ${f.page0 + 1}: retrying…`}</p>
                </li>
              ) : (
                <li key={f.page0} className="ws-fail hatch">
                  <StateBadge state="failed" />
                  <p className="ws-fail__text">
                    {`Page ${f.page0 + 1} could not be read: ${reasonText(f.errorClass)}`}
                  </p>
                  <GlassButton
                    tint="clear"
                    size="sm"
                    label={`Retry page ${f.page0 + 1}`}
                    disabled={held.has(f.page0)}
                    onClick={() => void retry(f.page0)}
                  >
                    Retry page
                  </GlassButton>
                </li>
              ),
            )}
          </ul>
          )}
      </div>
    </section>
  );
}
