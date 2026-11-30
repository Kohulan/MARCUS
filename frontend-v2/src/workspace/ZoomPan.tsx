// Page zoom for the page views (curator test 2026-11-30): the Paper view's pages, focus mode's
// page and the pick page. The page opens whole; +, − and Ctrl+wheel step through ZOOMS
// (EditorSource's steps), Fit goes back to whole, and a zoomed page moves by dragging (a mouse
// or a pen; touch scrolls by itself). The children (the sheet: the image and its boxes in
// percent, pageBox) sit in one layer whose width is the zoom, so the boxes follow without
// measuring.
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { GlassButton } from "../ui/GlassButton";
import { ZOOMS } from "./EditorSource";
import "./zoom.css";

/** A drag shorter than this (px) is a click (a marker keeps working on a zoomed page). */
const CLICK_SLOP = 4;

/**
 * A point on screen (clientX, clientY) in the 300 DPI page's pixels, given the shown page's
 * box on screen (`layer`: getBoundingClientRect of the sheet, so zoom and scroll are in it) and
 * the page's natural size. Clamped to the page; rounded to whole pixels.
 */
export function toPagePx(
  clientX: number,
  clientY: number,
  layer: DOMRect,
  natural: { w: number; h: number },
): [number, number] {
  const clamp = (v: number, max: number) => Math.min(Math.max(v, 0), max);
  const x = ((clientX - layer.left) / layer.width) * natural.w;
  const y = ((clientY - layer.top) / layer.height) * natural.h;
  return [Math.round(clamp(x, natural.w)), Math.round(clamp(y, natural.h))];
}

export function ZoomPan({
  label,
  tools,
  pan = true,
  className,
  children,
}: {
  /** The page's name ("Page 3"): the buttons say which page they zoom. */
  label: string;
  /** Buttons at the start of the zoom bar (the box tool). */
  tools?: ReactNode;
  /** Drag moves the page (off while a box is drawn on it). */
  pan?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const [step, setStep] = useState(0);
  const zoom = ZOOMS[step]!;
  const view = useRef<HTMLDivElement>(null);
  // The point of the view (fractions of the layer) kept in the middle across a zoom change.
  const anchor = useRef<{ fx: number; fy: number } | null>(null);

  const zoomTo = (next: number) => {
    const to = Math.min(Math.max(next, 0), ZOOMS.length - 1);
    const v = view.current;
    if (v && v.scrollWidth > 0 && v.scrollHeight > 0) {
      anchor.current = {
        fx: (v.scrollLeft + v.clientWidth / 2) / v.scrollWidth,
        fy: (v.scrollTop + v.clientHeight / 2) / v.scrollHeight,
      };
    }
    setStep(to);
  };
  const stepRef = useRef(step);
  stepRef.current = step;

  useLayoutEffect(() => {
    const v = view.current;
    const at = anchor.current;
    anchor.current = null;
    if (!v || !at) return;
    v.scrollLeft = at.fx * v.scrollWidth - v.clientWidth / 2;
    v.scrollTop = at.fy * v.scrollHeight - v.clientHeight / 2;
  }, [zoom]);

  // Ctrl+wheel (and a trackpad pinch, which browsers send as one) zooms; a plain wheel
  // scrolls. Not passive: the browser's own page zoom must not run too.
  useEffect(() => {
    const v = view.current;
    if (!v) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey || e.deltaY === 0) return;
      e.preventDefault();
      zoomToRef.current(stepRef.current + (e.deltaY < 0 ? 1 : -1));
    };
    v.addEventListener("wheel", onWheel, { passive: false });
    return () => v.removeEventListener("wheel", onWheel);
  }, []);
  const zoomToRef = useRef(zoomTo);
  zoomToRef.current = zoomTo;

  const drag = useRef<{
    x: number;
    y: number;
    id: number;
    moved: number;
  } | null>(null);
  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!pan || zoom === 1 || e.button !== 0 || e.pointerType === "touch")
      return;
    drag.current = { x: e.clientX, y: e.clientY, id: e.pointerId, moved: 0 };
  };
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    if (e.buttons === 0) {
      drag.current = null; // the button came up outside: no pan on a plain move
      return;
    }
    // moving: keep the pointer, so a release outside the view still ends the drag (a short
    // press is left alone, so a click on a marker stays a click)
    const moved = d.moved + Math.abs(d.x - e.clientX) + Math.abs(d.y - e.clientY);
    if (moved > CLICK_SLOP && !e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    }
    const dx = d.x - e.clientX;
    const dy = d.y - e.clientY;
    e.currentTarget.scrollLeft += dx;
    e.currentTarget.scrollTop += dy;
    drag.current = {
      ...d,
      x: e.clientX,
      y: e.clientY,
      moved: d.moved + Math.abs(dx) + Math.abs(dy),
    };
  };
  // a drag that moved is no click on the marker it started on
  const dragged = useRef(false);
  const onUp = () => {
    dragged.current = (drag.current?.moved ?? 0) > CLICK_SLOP;
    drag.current = null;
  };
  const onClickCapture = (e: MouseEvent) => {
    if (!dragged.current) return;
    dragged.current = false;
    e.preventDefault();
    e.stopPropagation();
  };

  const cls = [
    "zoompan",
    zoom > 1 ? "zoompan--zoomed" : "",
    pan && zoom > 1 ? "zoompan--pan" : "",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <div className="zoompan-frame">
      <div className="zoompan__bar">
        {tools}
        <GlassButton
          tint="clear"
          size="sm"
          label={`Zoom out, ${label}`}
          disabled={step === 0}
          onClick={() => zoomTo(step - 1)}
        >
          −
        </GlassButton>
        <span
          className="zoompan__level"
          aria-hidden="true"
        >{`${Math.round(zoom * 100)}%`}</span>
        <GlassButton
          tint="clear"
          size="sm"
          label={`Zoom in, ${label}`}
          disabled={step === ZOOMS.length - 1}
          onClick={() => zoomTo(step + 1)}
        >
          +
        </GlassButton>
        <GlassButton
          tint="clear"
          size="sm"
          label={`Fit, ${label}`}
          disabled={step === 0}
          onClick={() => zoomTo(0)}
        >
          Fit
        </GlassButton>
      </div>
      <div
        ref={view}
        className={cls}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onClickCapture={onClickCapture}
      >
        <div
          className="zoompan__layer"
          style={{ width: `${zoom * 100}%` }}
          data-zoom={zoom}
        >
          {children}
        </div>
      </div>
    </div>
  );
}
