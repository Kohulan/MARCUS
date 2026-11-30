// Page zoom (curator test 2026-11-30): +, −, Fit, Ctrl+wheel and drag to move a zoomed page;
// toPagePx maps a point on screen to the 300 DPI page's pixels at any zoom.
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { toPagePx, ZoomPan } from "./ZoomPan";

function layer(container: HTMLElement): HTMLElement {
  return container.querySelector<HTMLElement>(".zoompan__layer")!;
}

afterEach(() => vi.unstubAllGlobals());

describe("ZoomPan", () => {
  it("opens whole; + and − step through the zoom steps; Fit goes back to whole", () => {
    const { container } = render(
      <ZoomPan label="Page 1">
        <span>sheet</span>
      </ZoomPan>,
    );
    expect(layer(container).style.width).toBe("100%");
    expect(
      screen.getByRole("button", { name: "Zoom out, Page 1" }),
    ).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Zoom in, Page 1" }));
    expect(layer(container).style.width).toBe("150%");
    fireEvent.click(screen.getByRole("button", { name: "Zoom in, Page 1" }));
    expect(layer(container).style.width).toBe("200%");
    fireEvent.click(screen.getByRole("button", { name: "Zoom out, Page 1" }));
    expect(layer(container).style.width).toBe("150%");
    fireEvent.click(screen.getByRole("button", { name: "Fit, Page 1" }));
    expect(layer(container).style.width).toBe("100%");
  });

  it("stops at the largest step", () => {
    const { container } = render(<ZoomPan label="Page 1">x</ZoomPan>);
    const zin = screen.getByRole("button", { name: "Zoom in, Page 1" });
    for (let i = 0; i < 10; i++) fireEvent.click(zin);
    expect(layer(container).style.width).toBe("600%");
    expect(zin).toBeDisabled();
  });

  it("Ctrl+wheel zooms; a plain wheel scrolls the page and leaves the zoom", () => {
    const { container } = render(<ZoomPan label="Page 1">x</ZoomPan>);
    const view = container.querySelector<HTMLElement>(".zoompan")!;
    fireEvent.wheel(view, { deltaY: -100 });
    expect(layer(container).style.width).toBe("100%");
    fireEvent.wheel(view, { deltaY: -100, ctrlKey: true });
    expect(layer(container).style.width).toBe("150%");
    fireEvent.wheel(view, { deltaY: 100, ctrlKey: true });
    expect(layer(container).style.width).toBe("100%");
  });

  it("drags to move only when zoomed, and never when panning is off", () => {
    // jsdom has no PointerEvent: a MouseEvent with a pointerId and pointerType stands in
    class FakePointer extends MouseEvent {
      pointerId: number;
      pointerType: string;
      constructor(type: string, init: PointerEventInit = {}) {
        super(type, init);
        this.pointerId = init.pointerId ?? 1;
        this.pointerType = init.pointerType ?? "mouse";
      }
    }
    vi.stubGlobal("PointerEvent", FakePointer);
    const { container, rerender } = render(<ZoomPan label="Page 1">x</ZoomPan>);
    const view = container.querySelector<HTMLElement>(".zoompan")!;
    view.scrollLeft = 0;
    fireEvent.pointerDown(view, {
      button: 0,
      clientX: 100,
      clientY: 100,
      pointerId: 1,
      pointerType: "mouse",
    });
    fireEvent.pointerMove(view, { buttons: 1, clientX: 60, clientY: 100, pointerId: 1 });
    fireEvent.pointerUp(view, { pointerId: 1 });
    expect(view.scrollLeft).toBe(0); // whole page: nothing to move
    fireEvent.click(screen.getByRole("button", { name: "Zoom in, Page 1" }));
    fireEvent.pointerDown(view, {
      button: 0,
      clientX: 100,
      clientY: 100,
      pointerId: 2,
      pointerType: "mouse",
    });
    fireEvent.pointerMove(view, { buttons: 1, clientX: 60, clientY: 100, pointerId: 2 });
    fireEvent.pointerUp(view, { pointerId: 2 });
    expect(view.scrollLeft).toBe(40);
    rerender(
      <ZoomPan label="Page 1" pan={false}>
        x
      </ZoomPan>,
    );
    view.scrollLeft = 0;
    fireEvent.pointerDown(view, {
      button: 0,
      clientX: 100,
      clientY: 100,
      pointerId: 3,
      pointerType: "mouse",
    });
    fireEvent.pointerMove(view, { buttons: 1, clientX: 60, clientY: 100, pointerId: 3 });
    expect(view.scrollLeft).toBe(0);
  });

  it("a drag keeps the pointer (released outside, the page stops moving)", () => {
    class FakePointer extends MouseEvent {
      pointerId: number;
      pointerType: string;
      constructor(type: string, init: PointerEventInit = {}) {
        super(type, init);
        this.pointerId = init.pointerId ?? 1;
        this.pointerType = init.pointerType ?? "mouse";
      }
    }
    vi.stubGlobal("PointerEvent", FakePointer);
    const { container } = render(<ZoomPan label="Page 1">x</ZoomPan>);
    const view = container.querySelector<HTMLElement>(".zoompan")!;
    const capture = vi.fn();
    view.setPointerCapture = capture;
    fireEvent.click(screen.getByRole("button", { name: "Zoom in, Page 1" }));
    view.scrollLeft = 0;
    fireEvent.pointerDown(view, { button: 0, buttons: 1, clientX: 100, clientY: 100, pointerId: 4, pointerType: "mouse" });
    fireEvent.pointerMove(view, { buttons: 1, clientX: 90, clientY: 100, pointerId: 4 });
    expect(capture).toHaveBeenCalledWith(4);
    // the button came up outside the window: a move without it ends the drag
    fireEvent.pointerMove(view, { buttons: 0, clientX: 50, clientY: 100, pointerId: 4 });
    expect(view.scrollLeft).toBe(10);
  });

  it("keeps its children (boxes in percent) inside the zoomed layer", () => {
    const { container } = render(
      <ZoomPan label="Page 1">
        <button type="button">Structure [01]</button>
      </ZoomPan>,
    );
    expect(layer(container)).toContainElement(
      screen.getByRole("button", { name: "Structure [01]" }),
    );
  });
});

describe("toPagePx", () => {
  const natural = { w: 2480, h: 3508 };
  it("maps the centre of the shown page to the centre of the 300 DPI page", () => {
    const rect = { left: 10, top: 20, width: 500, height: 707.3 } as DOMRect;
    expect(toPagePx(260, 20 + 707.3 / 2, rect, natural)).toEqual([1240, 1754]);
  });

  it("maps through a zoomed and moved page (the layer's box on screen)", () => {
    // zoom 2 and moved left by 300 px: the layer starts at -290 and is 1000 px wide
    const rect = {
      left: -290,
      top: 20,
      width: 1000,
      height: 1414.6,
    } as DOMRect;
    expect(toPagePx(210, 20, rect, natural)).toEqual([1240, 0]);
  });

  it("clamps to the page", () => {
    const rect = { left: 0, top: 0, width: 100, height: 100 } as DOMRect;
    expect(toPagePx(-5, 500, rect, { w: 1000, h: 1000 })).toEqual([0, 1000]);
  });
});
