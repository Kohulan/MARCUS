// Boxes the curator draws (curator test 2026-11-30): "Box" draws a new box on the page, "Redraw"
// draws the selected structure's box again, "Delete box" removes a box the curator drew. A drag
// on the page (DrawLayer) gives the box in the 300 DPI page's pixels at any zoom (toPagePx); the
// server cuts the crop and the engines read it (marcus.core.boxes).
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState, type PointerEvent } from "react";
import { GlassButton } from "../ui/GlassButton";
import { api, ApiError, errorText, isBoxChanged } from "../api/client";
import { keys, refreshPaper } from "../api/queries";
import type { PaperDetail, SegmentOut } from "../api/types";
import { useToast } from "../ui/Toasts";
import { boxStyle } from "./pageBox";
import type { CardState } from "./cardState";
import { toPagePx } from "./ZoomPan";
import "./boxes.css";

export type Bbox = [number, number, number, number];

/** A drag shorter than this (page px, either side) is no box (the server wants 16). */
const MIN_SIDE = 16;

const REFUSALS: Record<string, string> = {
  decided: "Undo the decision first",
  candidate: "Pick the box first",
  not_segmented: "Open the page first",
  not_rendered: "The page is not ready",
  too_many: "Too many boxes on this page",
  built: "A built structure has no box of its own",
  built_touched: "Its built structures were checked: undo them first",
  not_drawn: "Only a box you drew can be deleted",
};

/** What a refused box change says (409 codes, marcus.core.boxes); else the API's text. */
export function boxRefusalText(err: unknown): string {
  if (err instanceof ApiError && err.status === 409 && REFUSALS[err.detail]) return REFUSALS[err.detail]!;
  return errorText(err);
}

/** The drag layer over a page sheet: a drag draws a box; its end hands it over in page px. */
export function DrawLayer({
  natural,
  label,
  onDone,
}: {
  natural: { w: number; h: number };
  label: string;
  onDone: (bbox: Bbox) => void;
}) {
  const start = useRef<{ x: number; y: number; id: number } | null>(null);
  const [drag, setDrag] = useState<Bbox | null>(null);
  const at = (e: PointerEvent<HTMLDivElement>) =>
    toPagePx(e.clientX, e.clientY, e.currentTarget.getBoundingClientRect(), natural);
  const box = (a: [number, number], b: [number, number]): Bbox => [
    Math.min(a[0], b[0]),
    Math.min(a[1], b[1]),
    Math.max(a[0], b[0]),
    Math.max(a[1], b[1]),
  ];
  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation(); // no pan, no marker click under it
    const [x, y] = at(e);
    start.current = { x, y, id: e.pointerId };
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setDrag([x, y, x, y]);
  };
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const s = start.current;
    if (!s || s.id !== e.pointerId) return;
    setDrag(box([s.x, s.y], at(e)));
  };
  const onUp = (e: PointerEvent<HTMLDivElement>) => {
    const s = start.current;
    start.current = null;
    setDrag(null);
    if (!s || s.id !== e.pointerId) return;
    const b = box([s.x, s.y], at(e));
    if (b[2] - b[0] >= MIN_SIDE && b[3] - b[1] >= MIN_SIDE) onDone(b);
  };
  return (
    <div
      className="box-draw"
      role="application"
      aria-label={`Draw a box on ${label}`}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={() => {
        start.current = null;
        setDrag(null);
      }}
    >
      {drag && <span className="box-draw__box" style={boxStyle(drag, natural.w, natural.h)} />}
    </div>
  );
}

/** The box changes for a page view: each saves, refreshes the paper, and says why it was refused. */
export function useBoxActions(paperId: string, reconnect: () => void) {
  const client = useQueryClient();
  const toast = useToast();
  const done = useCallback(() => {
    reconnect(); // the new reads stream in
    refreshPaper(client, paperId);
  }, [client, paperId, reconnect]);
  const fail = useCallback(
    (err: unknown) => {
      toast(boxRefusalText(err), "error");
      if (isBoxChanged(err)) refreshPaper(client, paperId); // redrawn in another tab
    },
    [toast, client, paperId],
  );
  const add = useCallback(
    (page0: number, bbox: Bbox) => api.addBox(paperId, page0, bbox).then(done, fail),
    [paperId, done, fail],
  );
  const redraw = useCallback(
    (segmentId: string, bbox: Bbox, seen: readonly number[] | null = null) =>
      api.redrawBox(segmentId, bbox, seen).then((out) => {
        // this tab's cards show the new box at once (a save right after sends it, not the old)
        client.setQueryData<PaperDetail>(keys.paper(paperId), (old) =>
          old
            ? { ...old, segments: old.segments.map((s) => (s.id === segmentId ? { ...s, bbox: out.bbox } : s)) }
            : old,
        );
        // the server dropped the old crop's edited R-group rows
        void client.invalidateQueries({ queryKey: keys.rgroupRows(segmentId) });
        done();
      }, fail),
    [client, paperId, done, fail],
  );
  const remove = useCallback((segmentId: string) => api.deleteBox(segmentId).then(done, fail), [done, fail]);
  return { add, redraw, remove };
}

/** What the selected structure's box allows (Redraw, Delete box), from its card's state. */
export type SelectedBox = {
  segmentId: string;
  /** The box the card shows: sent with a redraw (another tab's redraw since is refused). */
  bbox: readonly number[];
  canRedraw: boolean;
  canDelete: boolean;
  /** The card has a structure of the curator's own: a redraw asks first (it goes). */
  edited: boolean;
};

const DECIDED: CardState[] = ["accepted", "rejected"];

/**
 * The selected structure's box: its own card (not a repeat's marker: `listed`), not built, not
 * decided (Undo first); a box the curator drew (and nothing built from it) can be deleted.
 */
export function selectedBox(
  segment: SegmentOut | undefined,
  state: CardState | undefined,
  listed: boolean,
  hasBuilt: boolean,
): SelectedBox | null {
  if (!segment || !listed || state === undefined) return null;
  const built = segment.built_from != null || segment.idx >= 10_000;
  const decided = DECIDED.includes(state);
  return {
    segmentId: segment.id,
    bbox: segment.bbox,
    canRedraw: !built && !decided,
    canDelete: !!segment.drawn && segment.idx >= 900 && segment.idx < 1000 && !decided && !hasBuilt,
    edited: !!(segment.curation?.smiles || segment.curation?.molfile),
  };
}

export type DrawMode = "new" | "redraw";

/**
 * A page's drawing state: Box or Redraw pressed, then the drag's end hands the box over. Redraw
 * keeps the structure it was pressed for (a selection that moves on meanwhile changes nothing) and
 * sends the box that card showed. Esc ends a drawing; nothing else hears that Esc (focus mode
 * stays open).
 */
export function useBoxDrawing(
  selected: SelectedBox | null,
  onNew: (bbox: Bbox) => void,
  onRedraw: (segmentId: string, bbox: Bbox, seen: readonly number[]) => void,
) {
  const [state, setState] = useState<{ mode: DrawMode; target: SelectedBox | null } | null>(null);
  useEffect(() => {
    if (state === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      setState(null);
    };
    document.addEventListener("keydown", onKey, true); // before focus mode's own Esc
    return () => document.removeEventListener("keydown", onKey, true);
  }, [state]);
  const toggle = (mode: DrawMode) =>
    setState((s) => (s?.mode === mode ? null : { mode, target: mode === "redraw" ? selected : null }));
  const drawn = (bbox: Bbox) => {
    if (state?.mode === "new") onNew(bbox);
    else if (state?.mode === "redraw" && state.target) onRedraw(state.target.segmentId, bbox, state.target.bbox);
    setState(null);
  };
  const cancel = useCallback(() => setState(null), []);
  return { mode: state?.mode ?? null, toggle, drawn, cancel };
}

/** The box tool's buttons in a page's zoom bar: Box, Redraw (asks first when the structure was
 *  edited), Delete box (asks first). A pressed Box or Redraw reads Cancel. */
export function BoxTools({
  label,
  ready,
  drawing,
  onToggle,
  selected,
  onDelete,
}: {
  label: string;
  /** The page image is in (its natural size known). */
  ready: boolean;
  drawing: DrawMode | null;
  onToggle: (mode: DrawMode) => void;
  selected: SelectedBox | null;
  onDelete: (segmentId: string) => void;
}) {
  return (
    <span className="box-tools">
      <GlassButton
        tint="clear"
        size="sm"
        label={`Box, ${label}`}
        expanded={drawing === "new"}
        disabled={!ready}
        onClick={() => onToggle("new")}
      >
        {drawing === "new" ? "Cancel" : "Box"}
      </GlassButton>
      {(selected?.canRedraw || drawing === "redraw") && (
        <GlassButton
          tint="clear"
          size="sm"
          label={`Redraw, ${label}`}
          expanded={drawing === "redraw"}
          disabled={!ready}
          onClick={() => {
            const ask = drawing !== "redraw" && selected?.edited;
            if (ask && !window.confirm("Redraw drops this structure's edits. Go on?")) return;
            onToggle("redraw");
          }}
        >
          {drawing === "redraw" ? "Cancel" : "Redraw"}
        </GlassButton>
      )}
      {selected?.canDelete && (
        <GlassButton
          tint="clear"
          size="sm"
          label={`Delete box, ${label}`}
          onClick={() => {
            if (window.confirm("Delete this box?")) onDelete(selected.segmentId);
          }}
        >
          Delete box
        </GlassButton>
      )}
    </span>
  );
}
