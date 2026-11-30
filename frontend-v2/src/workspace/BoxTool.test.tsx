// Curator test 2026-11-30: draw a box on a page (a drag on the page, in 300 DPI page pixels at
// any zoom), and what the server's refusals say.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, ApiError } from "../api/client";
import { keys } from "../api/queries";
import { boxRefusalText, DrawLayer, useBoxActions } from "./BoxTool";

class FakePointer extends MouseEvent {
  pointerId: number;
  pointerType: string;
  constructor(type: string, init: PointerEventInit = {}) {
    super(type, init);
    this.pointerId = init.pointerId ?? 1;
    this.pointerType = init.pointerType ?? "mouse";
  }
}

afterEach(() => vi.unstubAllGlobals());

function layer(onDone: (bbox: [number, number, number, number]) => void, rect: Partial<DOMRect>) {
  vi.stubGlobal("PointerEvent", FakePointer);
  const { container } = render(<DrawLayer natural={{ w: 2000, h: 3000 }} label="Page 1" onDone={onDone} />);
  const el = container.querySelector<HTMLElement>(".box-draw")!;
  el.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 300, ...rect }) as DOMRect;
  el.setPointerCapture = () => undefined;
  return el;
}

describe("DrawLayer", () => {
  it("a drag gives the box in page pixels", () => {
    const done = vi.fn();
    const el = layer(done, {});
    fireEvent.pointerDown(el, { button: 0, clientX: 10, clientY: 30, pointerId: 1 });
    fireEvent.pointerMove(el, { clientX: 60, clientY: 90, pointerId: 1 });
    fireEvent.pointerUp(el, { clientX: 60, clientY: 90, pointerId: 1 });
    // the layer is 200 px wide for 2000 page px: x 10 -> 100, 60 -> 600; y 30 -> 300, 90 -> 900
    expect(done).toHaveBeenCalledWith([100, 300, 600, 900]);
  });

  it("a drag up and left gives the same box", () => {
    const done = vi.fn();
    const el = layer(done, {});
    fireEvent.pointerDown(el, { button: 0, clientX: 60, clientY: 90, pointerId: 1 });
    fireEvent.pointerUp(el, { clientX: 10, clientY: 30, pointerId: 1 });
    expect(done).toHaveBeenCalledWith([100, 300, 600, 900]);
  });

  it("at zoom 2, moved: still page pixels (Review Focus 3)", () => {
    const done = vi.fn();
    // zoomed: the layer is 400 x 600 on screen and starts 150 px left of the view
    const el = layer(done, { left: -150, top: 0, width: 400, height: 600 });
    fireEvent.pointerDown(el, { button: 0, clientX: 50, clientY: 60, pointerId: 1 });
    fireEvent.pointerUp(el, { clientX: 250, clientY: 160, pointerId: 1 });
    expect(done).toHaveBeenCalledWith([1000, 300, 2000, 800]);
  });

  it("a click or a tiny drag is no box", () => {
    const done = vi.fn();
    const el = layer(done, {});
    fireEvent.pointerDown(el, { button: 0, clientX: 10, clientY: 30, pointerId: 1 });
    fireEvent.pointerUp(el, { clientX: 11, clientY: 31, pointerId: 1 });
    expect(done).not.toHaveBeenCalled();
  });
});

describe("boxRefusalText", () => {
  it("says what to do first", () => {
    expect(boxRefusalText(new ApiError(409, "decided"))).toBe("Undo the decision first");
    expect(boxRefusalText(new ApiError(409, "candidate"))).toBe("Pick the box first");
    expect(boxRefusalText(new ApiError(409, "not_segmented"))).toBe("Open the page first");
    expect(boxRefusalText(new ApiError(409, "too_many"))).toBe("Too many boxes on this page");
    expect(boxRefusalText(new ApiError(409, "built_touched"))).toBe("Its built structures were checked: undo them first");
    expect(boxRefusalText(new ApiError(500, "boom"))).toBe("boom");
  });
});

describe("useBoxActions", () => {
  it("a redraw drops the cached edited rows of that structure (the server dropped them)", async () => {
    const client = new QueryClient();
    client.setQueryData(keys.rgroupRows("s1"), { rows: [{ compound: "1", groups: {} }], edited: true });
    vi.spyOn(api, "redrawBox").mockResolvedValue({ id: "s1", page: 0, idx: 0, bbox: [0, 0, 20, 20] });
    vi.spyOn(api, "getPaper").mockResolvedValue({} as never);
    const { result } = renderHook(() => useBoxActions("p1", () => undefined), {
      wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
    });
    await result.current.redraw("s1", [0, 0, 20, 20]);
    await waitFor(() => expect(client.getQueryState(keys.rgroupRows("s1"))?.isInvalidated).toBe(true));
  });
});
