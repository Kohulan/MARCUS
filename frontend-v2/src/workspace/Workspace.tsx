import {
  faFileLines,
  faTableCellsLarge,
} from "@fortawesome/free-solid-svg-icons";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import { isGone, isUuid } from "../api/client";
import { isPaperBusy } from "../api/status";
import { usePaper, useSteps } from "../api/queries";
import type { PaperDetail } from "../api/types";
import { heldOnlyReason } from "../coconut/held";
import SubmitForm from "../coconut/SubmitForm";
import { coconutCountForDoi, coconutLabel, type CoconutDoiCount } from "../lookup/coconutDoi";
import { usePageTitle } from "../pages/meta";
import { GlassButton } from "../ui/GlassButton";
import Icon from "../ui/Icon";
import SegmentedControl, { type SegmentedOption } from "../ui/SegmentedControl";
import GonePage, { OpenFailed } from "../ui/GonePage";
import { focusLost } from "../ui/focus";
import { paperName, structureTag } from "../ui/tag";
import { SegmentCompare } from "./Compare";
import ExportMenu from "./ExportMenu";
import FocusMode from "./FocusMode";
import { type CoconutStart, coconutStart } from "./coconutList";
import ModePrompt, { BackToPick } from "./ModePrompt";
import PickPanel from "./PagePicker";
import PickedColumn from "./PickedColumn";
import SideForm, { SideDrafts } from "./SideForm";
import type { SideDraft } from "../coconut/sideForm";
import PaperView from "./PaperView";
import ReviewGrid from "./ReviewGrid";
import { SegmentEditor } from "./SegmentEditor";
import { coconutStructures, submissionTitle } from "./coconutList";
import { CARD_OPEN_HINT, filterCounts, hasScaffold, segmentCard } from "./cardState";
import StatusBar from "./StatusBar";
import { annotationBusy, useAnnotation, useAutoRunRefresh } from "./useAnnotation";
import { useCardActions } from "./useCardActions";
import { useReviewRows, type ReviewRow } from "./useReviewRows";
import { RgroupPaper, useRgroupList } from "./useRgroupRows";
import { useWorkspace, type Workspace as WorkspaceState, type WorkspaceView } from "./useWorkspace";
import "./workspace.css";

/**
 * How many structures COCONUT already has for the paper's DOI (null: unknown or no DOI).
 * An answer is kept for the tab (each open of the paper, each Back to it, reads it); no
 * answer is not kept, so the next open asks again.
 */
function useCoconutCount(doi: string | null): CoconutDoiCount | null {
  const query = useQuery({
    queryKey: ["coconut-doi", doi],
    queryFn: async ({ signal }) => {
      const count = await coconutCountForDoi(doi ?? "", signal);
      if (count === null) throw new Error("no answer from COCONUT");
      return count;
    },
    enabled: Boolean(doi),
    staleTime: Infinity,
    retry: false,
  });
  return (doi && query.data) || null;
}

export default function Workspace() {
  const id = useParams().id ?? "";
  if (!isUuid(id)) return <NoPaper />;
  return <PaperWorkspace key={id} id={id} />;
}

function NoPaper() {
  usePageTitle("Paper · MARCUS");
  return <GonePage noun="paper" />;
}

/**
 * /app/papers/:id. The paper is read first; only a paper that exists mounts the frame (and
 * with it the live stream). A 404 or 422, at first or on any later refresh (deleted in another
 * tab, expired), shows the one gone page and unmounts the frame, so no stream or poll is left.
 */
function PaperWorkspace({ id }: { id: string }) {
  const query = usePaper(id);
  useSteps(id); // asked for with the paper, not after it (the frame reads it)
  const gone = isGone(query.error);
  usePageTitle(!gone && query.data ? `${paperName(query.data)} · MARCUS` : "Paper · MARCUS");

  if (gone) return <GonePage noun="paper" />;
  if (query.data) return <Frame id={id} />;
  if (query.isError) {
    return <OpenFailed noun="paper" error={query.error} onRetry={() => void query.refetch()} />;
  }
  return (
    <main className="ws" aria-busy="true">
      <div className="ws-head">
        <div className="ws-head__title">
          <span className="ws-skeleton ws-skeleton--title" aria-hidden="true" />
          <span className="ws-skeleton ws-skeleton--meta" aria-hidden="true" />
          <p className="visually-hidden" role="status">
            Loading the paper…
          </p>
        </div>
      </div>
    </main>
  );
}

const VIEW_OPTIONS: SegmentedOption<WorkspaceView>[] = [
  { value: "review", label: <><Icon icon={faTableCellsLarge} className="seg__icon" />Review</> },
  { value: "paper", label: <><Icon icon={faFileLines} className="seg__icon" />Paper</> },
];

function Frame({ id }: { id: string }) {
  const ws = useWorkspace(id);
  const paper = ws.paper;
  if (!paper) return null; // the outer component mounts the frame only with a paper
  return <PaperFrame ws={ws} paper={paper} />;
}

function PaperFrame({ ws, paper }: { ws: WorkspaceState; paper: PaperDetail }) {
  const reasonId = useId();
  const rows = useReviewRows(paper, ws.segments, ws.steps);
  const counts = useMemo(() => filterCounts(rows), [rows]);
  const tags = useMemo(() => new Map(rows.map((r) => [r.segmentId, r.n])), [rows]);
  // Pick mode (owner, 2026-11-26): the page open (its structures stand beside it, so the list
  // below hides) and the structure whose COCONUT form is open there.
  const [pickPage, setPickPage] = useState<number | null>(null);
  const [pickForm, setPickForm] = useState<string | null>(null);
  // The Paper view's COCONUT form (Accept there, or Use this one in Compare); it closes when
  // the view changes, so a form closed before never comes back.
  const [paperForm, setPaperForm] = useState<string | null>(null);
  // what was typed in each side form, so a closed form opens again as it was left
  const [sideDrafts] = useState(() => new Map<string, SideDraft>());
  const pickPageOpen = paper.ocsr_mode === "pick" && pickPage !== null;
  useEffect(() => {
    if (pickPage === null) setPickForm(null); // back on the page tiles: the form goes
  }, [pickPage]);
  useEffect(() => {
    if (ws.view !== "paper") setPaperForm(null); // another view: the Paper view's form goes
  }, [ws.view]);
  const review = useRef<HTMLDivElement>(null);
  // Esc in focus mode: the grid comes back with this segment's card selected and focused.
  const [returnTo, setReturnTo] = useState<string | null>(null);
  const focused =
    ws.view === "review" && ws.focus ? ws.segments.find((s) => s.id === ws.selection) : undefined;

  const { focus, selection, setSelection, closeFocus } = ws;
  useEffect(() => {
    if (returnTo === null || focus) return;
    setReturnTo(null);
    if (selection !== returnTo) setSelection(returnTo);
    (segmentCard(review.current, returnTo) ?? review.current)?.focus();
  }, [returnTo, focus, selection, setSelection]);

  const close = (segmentId: string) => {
    setReturnTo(segmentId);
    closeFocus();
  };

  const inCoconut = useCoconutCount(paper.doi);
  // The open form's starting organisms, fixed when it opens (a later change of the annotation
  // does not rewrite them); `waiting`: the annotation had not answered yet or was still running,
  // so its answer when it ends still starts them (the form takes them only if the curator has not
  // typed organisms).
  const [sending, setSending] = useState<(CoconutStart & { waiting: boolean }) | null>(null);
  // Repeats not linked on this read: a compound could be sent twice, so wait for the next one.
  const linking = paper.links_ready === false;
  const annotation = useAnnotation(paper.id).data;
  useAutoRunRefresh(paper.id, ws.steps);
  // R-group rows: one list for the paper's scaffolds, polled while a reading is in flight
  const scaffolds = useMemo(
    () => ws.segments.some((s) => hasScaffold(s, paper.engine)),
    [ws.segments, paper.engine],
  );
  const rgroupList = useRgroupList(paper.id, scaffolds).data;
  // Accepted structures that have one, numbered as their tags (all segments, before filters),
  // each with the side form's starting name and structural comment, and its drawing.
  const toCoconut = useMemo(
    () => coconutStructures(ws.segments, paper.engine, rgroupList),
    [ws.segments, paper.engine, rgroupList],
  );
  const sendCount = linking ? 0 : toCoconut.send.length;
  if (sending?.waiting && annotation !== undefined && !annotationBusy(annotation)) {
    setSending({ ...coconutStart(annotation), waiting: false });
  }
  return (
    <RgroupPaper.Provider value={paper.id}>
    <SideDrafts.Provider value={sideDrafts}>
    <main className="ws">
      <header className="ws-head">
        <div className="ws-head__title">
          <h1 className="ws-title">{paperName(paper)}</h1>
          <p className="ws-meta">
            {paper.title?.trim() && <span className="ws-meta__file">{paper.display_name}</span>}
            {paper.doi && (
              <a
                className="ws-meta__doi"
                href={`https://doi.org/${encodeURI(paper.doi)}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                {paper.doi}
              </a>
            )}
            {inCoconut && (
              <a
                href={inCoconut.url}
                target="_blank"
                rel="noopener noreferrer"
              >
                {coconutLabel(inCoconut)}
              </a>
            )}
          </p>
        </div>
        <div className="ws-head__actions glassbed">
          <ExportMenu paperId={paper.id} annotated={Boolean(annotation?.values)} />
          <div className="ws-send">
            <GlassButton
              tint="green"
              disabled={sendCount === 0}
              describedBy={sendCount === 0 ? reasonId : undefined}
              hasPopup="dialog"
              onClick={() =>
                setSending({
                  ...coconutStart(annotation),
                  waiting: annotation === undefined || annotationBusy(annotation),
                })
              }
            >
              {`Send ${sendCount} to COCONUT`}
            </GlassButton>
            {sendCount === 0 && (
              <span id={reasonId} className="ws-send__why">
                {linking
                  ? "Checking repeats, try again soon"
                  : toCoconut.held.length > 0
                    ? heldOnlyReason(toCoconut.held)
                    : "Accept a structure first"}
              </span>
            )}
          </div>
        </div>
      </header>

      <div className="ws-tools">
        {/* One porcelain pill; the green knob slides under the view shown (owner, 2026-11-26). */}
        <SegmentedControl label="View" value={ws.view} options={VIEW_OPTIONS} onChange={ws.setView} />
        {/* From the rows, as the grid's filters count; the tool home, which has no rows,
            reads the server's counts (GET /papers). */}
        <ul className="ws-counts" aria-label="Counts">
          <li>{`${counts.all} ${counts.all === 1 ? "structure" : "structures"}`}</li>
          <li className="ws-counts__accepted">{`${counts.accepted} accepted`}</li>
          <li className="ws-counts__check">{`${counts["to-check"]} to check`}</li>
          <li className="ws-counts__review">{`${counts["to-review"]} to review`}</li>
          <li className="ws-counts__rejected">{`${counts.rejected} rejected`}</li>
          {counts.failed > 0 && <li className="ws-counts__failed">{`${counts.failed} failed`}</li>}
        </ul>
      </div>
      {/* Every structure card points here (aria-describedby): Enter opens it. */}
      <span id={CARD_OPEN_HINT} className="visually-hidden">
        Enter: open
      </span>

      <StatusBar paper={paper} steps={ws.steps} live={ws.live} />

      {paper.ocsr_mode === "ask" && paper.status !== "failed" && (
        <ModePrompt
          paperId={paper.id}
          name={paper.display_name}
          pages={paper.pages}
          reconnect={ws.live.reconnect}
        />
      )}
      {/* Only while reading: a finished paper has nothing left to stop (owner review). */}
      {paper.ocsr_mode === "auto" && isPaperBusy(paper.status) && (
        <BackToPick paperId={paper.id} reconnect={ws.live.reconnect} />
      )}
      {paper.ocsr_mode === "pick" && (
        <PickPanel
          paper={paper}
          segments={ws.segments}
          candidates={ws.candidates}
          allSteps={ws.allSteps}
          reconnect={ws.live.reconnect}
          side={(page0) => (
            <>
              <PickedColumn
                ws={ws}
                rows={rows}
                page0={page0}
                onAccept={setPickForm}
                form={pickForm}
                onForm={setPickForm}
              />
              {pickForm !== null && (
                <SideForm
                  key={pickForm}
                  ws={ws}
                  rows={rows}
                  segmentId={pickForm}
                  onClose={() => {
                    setPickForm(null);
                    segmentCard(document, pickForm)?.focus(); // back on its card
                  }}
                />
              )}
            </>
          )}
          onOpenPage={setPickPage}
          withForm={pickForm !== null}
          tags={tags}
        />
      )}

      {pickPageOpen ? null : ws.view === "paper" ? (
        <section className="ws-view ws-view--paper" aria-label="Paper view">
          <PaperView ws={ws} rows={rows} side={paperForm} onSide={setPaperForm} />
        </section>
      ) : (
        <section className="ws-view ws-view--review" aria-label="Review view">
          {focused && (
            <FocusMode
              ws={ws}
              rows={rows}
              segment={focused}
              onClose={close}
            />
          )}
          {/* Hidden, not unmounted, in focus mode: the grid keeps its filter and selection. */}
          <div ref={review} className="ws-review" hidden={focused !== undefined} tabIndex={-1}>
            <ReviewGrid ws={ws} rows={rows} counts={counts} />
          </div>
        </section>
      )}

      {/* "Use this one" accepts, as Accept does: the COCONUT form opens where Accept opens it
          (the pick page beside the open page, the Paper view; owner, 2026-11-26). */}
      <OpenDialog
        ws={ws}
        paper={paper}
        rows={rows}
        onAccepted={(id) => {
          if (pickPageOpen) setPickForm(id);
          else if (ws.view === "paper") setPaperForm(id);
        }}
      />

      {sending && (
        <SubmitForm
          paper={{ id: paper.id, title: paper.title, doi: paper.doi }}
          structures={toCoconut.send}
          held={toCoconut.held}
          initial={{
            title: submissionTitle({ firstAuthor: paper.first_author, year: paper.year }),
            ...(sending.organisms.length > 0 ? { organisms: sending.organisms } : {}),
          }}
          organismsNote={sending.note}
          onClose={() => setSending(null)}
        />
      )}
    </main>
    </SideDrafts.Provider>
    </RgroupPaper.Provider>
  );
}

/**
 * Compare engines or the structure editor, wherever it was opened (focus mode, a card, the
 * Paper view's list): one place, pinned to its segment, gone with it.
 */
function OpenDialog({
  ws,
  paper,
  rows,
  onAccepted,
}: {
  ws: WorkspaceState;
  paper: PaperDetail;
  rows: ReviewRow[];
  /** "Use this one" accepted this structure (the COCONUT form may open for it). */
  onAccepted?: (segmentId: string) => void;
}) {
  const { started } = useCardActions(paper.id, ws.live.reconnect);
  const segment = ws.dialog && ws.segments.find((s) => s.id === ws.dialog!.segmentId);
  if (!ws.dialog || !segment) return null;
  if (ws.dialog.kind === "edit") {
    return (
      <SegmentEditor
        key={segment.id}
        paperId={paper.id}
        paperEngine={paper.engine}
        segment={segment}
        onClose={ws.closeDialog}
      />
    );
  }
  const at = rows.findIndex((r) => r.segmentId === segment.id);
  return (
    <SegmentCompare
      key={segment.id}
      paperId={paper.id}
      paperEngine={paper.engine}
      segment={segment}
      steps={ws.allSteps}
      tag={structureTag(rows[at]?.n ?? at + 1)}
      onStarted={started}
      onClose={ws.closeDialog}
      // "Use this one" accepts: the card's Compare button goes (it leaves To check), so a
      // focus that fell with it goes to the card (after the next frame, once re-rendered).
      onSaved={() => {
        onAccepted?.(segment.id);
        requestAnimationFrame(() => {
          if (focusLost()) segmentCard(document, segment.id)?.focus();
        });
      }}
    />
  );
}
