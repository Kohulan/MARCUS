// A scaffold's R-group rows: hidden where the feature is off, the action and its progress, the
// table (columns from the labels, model text as text), failures in words, the list polled only
// while a reading is in flight, and the words the helpers pin.
import { QueryClientProvider, type QueryClient } from "@tanstack/react-query";
import { act, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, api } from "../api/client";
import { reasonText } from "../api/reasons";
import { createQueryClient } from "../api/queries";
import type {
  BuildFailure,
  PredictionOut,
  RgroupExtractionOut,
  RgroupList,
  SegmentOut,
} from "../api/types";
import { hasScaffold, scaffoldPrediction, shownStructure } from "./cardState";
import { BUILD, COULD_NOT_BUILD, READINGS_DIFFER, failureText } from "./built";
import RgroupRows from "./RgroupRows";
import {
  anyRgroupActive,
  compoundCount,
  extractionFor,
  isRgroupActive,
  RGROUP_NOTE,
  rgroupFailure,
  rgroupProgress,
} from "./rgroups";
import { RGROUP_POLL_MS, RgroupPaper, useRgroupList } from "./useRgroupRows";

const PAPER = "11111111-1111-4111-8111-111111111111";
const PRED = "22222222-2222-4222-8222-222222222222";
const SEG = "33333333-3333-4333-8333-333333333333";

function extraction(over: Partial<RgroupExtractionOut> = {}): RgroupExtractionOut {
  return {
    prediction_id: PRED,
    segment_id: "s",
    status: "done",
    labels: ["R1", "R2"],
    rows: [
      { compound: "3a", groups: { R1: "OMe", R2: "H" } },
      { compound: "3b", groups: { R1: "H", R2: "OMe" } },
    ],
    truncated: false,
    error: null,
    model: "nuextract3-rgroup-v1",
    model_version: "vision Q8_0 llama.cpp b12554",
    created_at: null,
    updated_at: null,
    finished_at: null,
    ...over,
  };
}

const list = (available: boolean, ...extractions: RgroupExtractionOut[]): RgroupList => ({
  available,
  extractions,
});

let client: QueryClient;

function wrap(children: ReactNode) {
  return (
    <QueryClientProvider client={client}>
      <RgroupPaper.Provider value={PAPER}>{children}</RgroupPaper.Provider>
    </QueryClientProvider>
  );
}

function show(compact = false, failures: BuildFailure[] | null = null) {
  return render(
    wrap(
      <RgroupRows
        predictionId={PRED}
        segmentId={SEG}
        failures={failures}
        labels={["R1", "R2"]}
        tag="[03]"
        box={[1, 2, 30, 40]}
        compact={compact}
      />,
    ),
  );
}

beforeEach(() => {
  client = createQueryClient();
  client.setDefaultOptions({ queries: { retry: false } });
  // no rows edited by the curator unless a test says so (curator test 2026-11-30)
  vi.spyOn(api, "getRgroupRows").mockResolvedValue({ rows: [], edited: false });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("RgroupRows", () => {
  it("where the deployment cannot read R-groups only Edit is offered (curator test 2026-11-30)", async () => {
    const get = vi.spyOn(api, "getPaperRgroups").mockResolvedValue(list(false));
    show();
    await waitFor(() => expect(get).toHaveBeenCalledWith(PAPER, expect.anything()));
    expect((await screen.findAllByRole("button")).map((b) => b.textContent)).toEqual(["Edit"]);
  });

  it("still shows rows read before the feature was turned off, with no reading action", async () => {
    vi.spyOn(api, "getPaperRgroups").mockResolvedValue(list(false, extraction()));
    show();
    expect(await screen.findByRole("table")).toBeInTheDocument();
    // building and editing need no model: the only actions left
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual([BUILD, "Edit"]);
  });

  it("starts a reading, then shows it queued", async () => {
    const get = vi
      .spyOn(api, "getPaperRgroups")
      .mockResolvedValueOnce(list(true))
      .mockResolvedValue(list(true, extraction({ status: "queued", rows: null })));
    const start = vi.spyOn(api, "startRgroups").mockResolvedValue({ step_id: "st" });
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Extract R-groups" }));
    await waitFor(() => expect(start).toHaveBeenCalledWith(PRED, false));
    expect(await screen.findByText("Queued", { selector: ".badge" })).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
    expect(get).toHaveBeenCalledTimes(2); // read again after the start
    expect(screen.getByRole("status")).toHaveTextContent("Queued");
  });

  it("a reading about to start by itself shows Queued where the button was, then the rows without a click", async () => {
    vi.spyOn(api, "getPaperRgroups").mockResolvedValue({ ...list(true), auto_pending: [PRED] });
    const start = vi.spyOn(api, "startRgroups");
    show();
    expect(await screen.findByText("Queued", { selector: ".badge" })).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
    vi.mocked(api.getPaperRgroups).mockResolvedValue(list(true, extraction()));
    await client.invalidateQueries({ queryKey: ["rgroups", PAPER] });
    expect(await screen.findByRole("table")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run again" })).toBeInTheDocument();
    expect(start).not.toHaveBeenCalled();
  });

  it("another scaffold about to be read leaves this one's button", async () => {
    vi.spyOn(api, "getPaperRgroups").mockResolvedValue({ ...list(true), auto_pending: ["other"] });
    show();
    expect(await screen.findByRole("button", { name: "Extract R-groups" })).toBeInTheDocument();
  });

  it("says why a start was refused", async () => {
    vi.spyOn(api, "getPaperRgroups").mockResolvedValue(list(true));
    vi.spyOn(api, "startRgroups").mockRejectedValue(
      new ApiError(503, "The R-group model is not running"),
    );
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Extract R-groups" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Not started: The R-group model is not running",
    );
    expect(screen.getByRole("button", { name: "Extract R-groups" })).toBeEnabled();
  });

  it("shows a running reading in words", async () => {
    vi.spyOn(api, "getPaperRgroups").mockResolvedValue(
      list(true, extraction({ status: "running", rows: null })),
    );
    show();
    expect(await screen.findByText("Reading R-groups…", { selector: ".badge" })).toBeInTheDocument();
  });

  it("shows the rows as a table: one row per compound, one column per label", async () => {
    vi.spyOn(api, "getPaperRgroups").mockResolvedValue(list(true, extraction()));
    show();
    const table = await screen.findByRole("table");
    expect(within(table).getByText(RGROUP_NOTE).tagName).toBe("CAPTION");
    const heads = within(table).getAllByRole("columnheader").map((h) => h.textContent);
    expect(heads).toEqual(["Compound", "R1", "R2"]);
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows.map((r) => [...r.children].map((c) => c.textContent))).toEqual([
      ["3a", "OMe", "H"],
      ["3b", "H", "OMe"],
    ]);
    expect(within(table).getAllByRole("rowheader").map((h) => h.textContent)).toEqual(["3a", "3b"]);
    expect(screen.getByRole("region", { name: "R-group table of [03]" })).toHaveAttribute("tabindex", "0");
    expect(screen.getByRole("button", { name: "Run again" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("R-groups read: 2 compounds");
  });

  it("asks for a re-run once it has rows", async () => {
    vi.spyOn(api, "getPaperRgroups").mockResolvedValue(list(true, extraction()));
    const start = vi.spyOn(api, "startRgroups").mockResolvedValue({ step_id: "st" });
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Run again" }));
    await waitFor(() => expect(start).toHaveBeenCalledWith(PRED, true));
  });

  it("keeps model text as text, and an own-key lookup only", async () => {
    const hostile = "<img src=x onerror=alert(1)>";
    vi.spyOn(api, "getPaperRgroups").mockResolvedValue(
      list(
        true,
        extraction({
          labels: ["__proto__", "R1"],
          rows: [{ compound: hostile, groups: { R1: "<b>Cl</b>" } }],
        }),
      ),
    );
    const { container } = show();
    const table = await screen.findByRole("table");
    expect(within(table).getByText(hostile)).toBeInTheDocument();
    expect(within(table).getByText("<b>Cl</b>")).toBeInTheDocument();
    expect(container.querySelector("img, b")).toBeNull();
    const cells = within(table).getAllByRole("cell").map((c) => c.textContent);
    expect(cells).toEqual(["", "<b>Cl</b>"]); // __proto__ is not an own key: empty
  });

  it("says when no definitions were found, and when the answer was cut short", async () => {
    vi.spyOn(api, "getPaperRgroups").mockResolvedValue(list(true, extraction({ rows: [] })));
    show();
    expect(await screen.findByText("No R-group definitions found on the page.")).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
    client.setQueryData(["rgroups", PAPER], list(true, extraction({ truncated: true })));
    expect(await screen.findByText("Cut short: later rows are missing.")).toBeInTheDocument();
  });

  it("says why a reading failed and offers to try again", async () => {
    vi.spyOn(api, "getPaperRgroups").mockResolvedValue(
      list(true, extraction({ status: "failed", rows: null, error: "bad_input" })),
    );
    show();
    expect(
      await screen.findByText("R-groups not read: the page image could not be read.", {
        selector: ".rg__problem",
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("offers no reading for a structure whose only label is *, but shows rows read before", async () => {
    const get = vi.spyOn(api, "getPaperRgroups").mockResolvedValue(list(true));
    const only = render(wrap(<RgroupRows predictionId={PRED} segmentId={SEG} labels={["*"]} tag="[03]" />));
    await waitFor(() => expect(get).toHaveBeenCalled());
    expect(only.container).toBeEmptyDOMElement();
    only.unmount();
    get.mockResolvedValue(list(true, extraction({ labels: ["*"], rows: [{ compound: "3a", groups: { "*": "H" } }] })));
    client = createQueryClient();
    render(wrap(<RgroupRows predictionId={PRED} segmentId={SEG} labels={["*"]} tag="[03]" />));
    expect(await screen.findByRole("table")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("keeps earlier rows over a failed re-run", async () => {
    vi.spyOn(api, "getPaperRgroups").mockResolvedValue(
      list(true, extraction({ status: "failed", error: "timeout" })),
    );
    show();
    expect(await screen.findByRole("table")).toBeInTheDocument();
    expect(
      screen.getByText("R-groups not read: it took too long.", { selector: ".rg__problem" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run again" })).toBeInTheDocument();
  });

  it("scrolls inside the card", async () => {
    vi.spyOn(api, "getPaperRgroups").mockResolvedValue(list(true, extraction()));
    const { container } = show(true);
    await screen.findByRole("table");
    expect(container.querySelector(".rg")).toHaveClass("rg--compact");
  });
});

describe("useRgroupList", () => {
  it("reads the list again only while a reading is in flight", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const get = vi
      .spyOn(api, "getPaperRgroups")
      .mockResolvedValueOnce(list(true, extraction({ status: "queued", rows: null })))
      .mockResolvedValueOnce(list(true, extraction({ status: "running", rows: null })))
      .mockResolvedValue(list(true, extraction()));
    const { result } = renderHook(() => useRgroupList(PAPER, true), {
      wrapper: ({ children }) => wrap(children),
    });
    await waitFor(() => expect(result.current.data?.extractions[0]?.status).toBe("queued"));
    await act(() => vi.advanceTimersByTimeAsync(RGROUP_POLL_MS));
    await waitFor(() => expect(result.current.data?.extractions[0]?.status).toBe("running"));
    await act(() => vi.advanceTimersByTimeAsync(RGROUP_POLL_MS));
    await waitFor(() => expect(result.current.data?.extractions[0]?.status).toBe("done"));
    const calls = get.mock.calls.length;
    await act(() => vi.advanceTimersByTimeAsync(RGROUP_POLL_MS * 3));
    expect(get.mock.calls.length).toBe(calls); // done: no more reads
  });

  it("reads the list again while a reading is about to start by itself", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const get = vi
      .spyOn(api, "getPaperRgroups")
      .mockResolvedValueOnce({ ...list(true), auto_pending: [PRED] })
      .mockResolvedValue(list(true, extraction()));
    const { result } = renderHook(() => useRgroupList(PAPER, true), {
      wrapper: ({ children }) => wrap(children),
    });
    await waitFor(() => expect(result.current.data?.auto_pending).toEqual([PRED]));
    await act(() => vi.advanceTimersByTimeAsync(RGROUP_POLL_MS));
    await waitFor(() => expect(result.current.data?.extractions[0]?.status).toBe("done"));
    const calls = get.mock.calls.length;
    await act(() => vi.advanceTimersByTimeAsync(RGROUP_POLL_MS * 3));
    expect(get.mock.calls.length).toBe(calls);
  });

  it("never asks for a paper without a scaffold", async () => {
    const get = vi.spyOn(api, "getPaperRgroups").mockResolvedValue(list(true));
    renderHook(() => useRgroupList(PAPER, false), { wrapper: ({ children }) => wrap(children) });
    await act(() => Promise.resolve());
    expect(get).not.toHaveBeenCalled();
  });
});

describe("the words and choices", () => {
  it("tells readings in flight", () => {
    expect(isRgroupActive("queued") && isRgroupActive("running")).toBe(true);
    expect(isRgroupActive("done") || isRgroupActive("failed") || isRgroupActive("none")).toBe(false);
    expect(anyRgroupActive(list(true, extraction()))).toBe(false);
    expect(anyRgroupActive(list(true, extraction({ status: "running" })))).toBe(true);
    expect(anyRgroupActive(undefined)).toBe(false);
  });

  it("finds one prediction's reading", () => {
    const l = list(true, extraction({ prediction_id: "a" }), extraction({ prediction_id: "b" }));
    expect(extractionFor(l, "b")?.prediction_id).toBe("b");
    expect(extractionFor(l, "c")).toBeUndefined();
    expect(extractionFor(undefined, "b")).toBeUndefined();
    expect(extractionFor(l, undefined)).toBeUndefined();
  });

  it("pins the words", () => {
    expect(rgroupProgress("queued")).toBe("Queued");
    expect(rgroupProgress("running")).toBe("Reading R-groups…");
    expect(rgroupFailure("engine_error")).toBe("R-groups not read: the model failed.");
    expect(rgroupFailure(null)).toBe("R-groups not read: an unknown error.");
    expect(reasonText("worker_lost", "rgroups")).toBe("the worker stopped");
    expect(compoundCount(1)).toBe("1 compound");
    expect(compoundCount(3)).toBe("3 compounds");
  });

  it("offers rows only for a shown scaffold prediction", () => {
    const pred = (over: Partial<PredictionOut>): PredictionOut => ({
      id: "p", engine: "decimer", engine_version: "2.7", smiles: "CCO", molfile: null,
      valid: true, ms: 1, cached: false, created_at: "2026-11-18T10:00:00Z", ...over,
    });
    const seg = (curation: SegmentOut["curation"], predictions: PredictionOut[]): SegmentOut =>
      ({ id: "s", page: 0, idx: 0, bbox: [0, 0, 1, 1], curation, predictions }) as SegmentOut;
    const scaffold = pred({ smiles: "[R1]c1ccccc1", valid: false, rgroups: ["R1"] });
    expect(scaffoldPrediction(shownStructure(seg(null, [scaffold]), "decimer"))?.id).toBe("p");
    expect(hasScaffold(seg(null, [pred({})]), "decimer")).toBe(false);
    const cur = (over: object) =>
      ({ status: "unchecked", smiles: null, molfile: null, note: null, ...over }) as SegmentOut["curation"];
    // an edited structure keeps the rows while it still has R-groups
    expect(hasScaffold(seg(cur({ smiles: "Cc1ccccc1*", rgroups: ["R1"] }), [scaffold]), "decimer")).toBe(true);
    expect(hasScaffold(seg(cur({ smiles: "Cc1ccccc1", rgroups: [] }), [scaffold]), "decimer")).toBe(false);
  });
});

describe("Build structures (Markush Phase 3)", () => {
  it("shows Build structures once the rows are done", async () => {
    vi.spyOn(api, "getPaperRgroups").mockResolvedValue(list(true, extraction()));
    show();
    expect(await screen.findByRole("button", { name: BUILD })).toBeInTheDocument();
  });

  it.each([
    ["queued", extraction({ status: "queued", rows: null })],
    ["no rows", extraction({ rows: [] })],
  ])("has no Build structures while %s", async (_, ext) => {
    vi.spyOn(api, "getPaperRgroups").mockResolvedValue(list(true, ext));
    show();
    await screen.findByRole("region", { name: "R-groups of [03]" });
    expect(screen.queryByRole("button", { name: BUILD })).toBeNull();
  });

  it("Build posts and refreshes the paper", async () => {
    vi.spyOn(api, "getPaperRgroups").mockResolvedValue(list(true, extraction()));
    let done!: (v: { built: number; kept: number; removed: number; failures: [] }) => void;
    const build = vi
      .spyOn(api, "buildStructures")
      .mockReturnValue(new Promise((r) => (done = r)));
    const getPaper = vi.spyOn(api, "getPaper").mockResolvedValue({} as never);
    show();
    const button = await screen.findByRole("button", { name: BUILD });
    fireEvent.click(button);
    expect(build).toHaveBeenCalledWith(SEG, [1, 2, 30, 40]);
    await waitFor(() => expect(screen.getByRole("button", { name: BUILD })).toBeDisabled());
    await act(async () => done({ built: 2, kept: 0, removed: 0, failures: [] }));
    await waitFor(() => expect(screen.getByRole("button", { name: BUILD })).not.toBeDisabled());
    void getPaper;
  });

  it("a build on another engine's reading says which (owner, 2026-11-26)", async () => {
    vi.spyOn(api, "getPaperRgroups").mockResolvedValue(list(true, extraction()));
    vi.spyOn(api, "buildStructures").mockResolvedValue({
      built: 3, kept: 0, removed: 0, failures: [], scaffold_engine: "decimer",
    });
    vi.spyOn(api, "getPaper").mockResolvedValue({} as never);
    show();
    fireEvent.click(await screen.findByRole("button", { name: BUILD }));
    expect(await screen.findByText("Built on DECIMER's reading")).toBeInTheDocument();
  });

  it("a reading left out for another core says so (owner, 2026-11-27)", async () => {
    vi.spyOn(api, "getPaperRgroups").mockResolvedValue(list(true, extraction()));
    vi.spyOn(api, "buildStructures").mockResolvedValue({
      built: 0, kept: 0, removed: 0, failures: [], scaffold_engine: null, readings_differ: true,
    });
    vi.spyOn(api, "getPaper").mockResolvedValue({} as never);
    show();
    fireEvent.click(await screen.findByRole("button", { name: BUILD }));
    expect(await screen.findByText(READINGS_DIFFER)).toBeInTheDocument();
  });

  it("a failed build says why", async () => {
    vi.spyOn(api, "getPaperRgroups").mockResolvedValue(list(true, extraction()));
    vi.spyOn(api, "buildStructures").mockRejectedValue(new ApiError(503, "busy, try again"));
    show();
    fireEvent.click(await screen.findByRole("button", { name: BUILD }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Not built: busy, try again");
  });

  it("lists what could not be built", async () => {
    vi.spyOn(api, "getPaperRgroups").mockResolvedValue(list(true, extraction()));
    show(false, [{ compound: "3c", reason: 'unknown substituent "Tig"' }]);
    expect(await screen.findByText(COULD_NOT_BUILD)).toBeInTheDocument();
    expect(screen.getByRole("listitem")).toHaveTextContent('3c: unknown substituent "Tig"');
  });

  it("Edit turns the table into fields; Save sends the rows and shows them as edited", async () => {
    vi.spyOn(api, "getPaperRgroups").mockResolvedValue(list(true, extraction()));
    const put = vi
      .spyOn(api, "putRgroupRows")
      .mockImplementation((_s, rows) => Promise.resolve({ rows, edited: true }));
    show();
    await screen.findByRole("table"); // the reading is in
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const table = screen.getByRole("table");
    const r1 = within(table).getByLabelText("R1 of 3a");
    expect(r1).toHaveValue("OMe");
    fireEvent.change(r1, { target: { value: "OH" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(put).toHaveBeenCalledTimes(1));
    expect(put.mock.calls[0]![0]).toBe(SEG);
    expect(put.mock.calls[0]![2]).toEqual([1, 2, 30, 40]); // the box shown
    expect(put.mock.calls[0]![1]).toEqual([
      { compound: "3a", groups: { R1: "OH", R2: "H" } },
      { compound: "3b", groups: { R1: "H", R2: "OMe" } },
    ]);
    expect(await screen.findByText("Edited")).toBeInTheDocument();
    expect(within(screen.getByRole("table")).getByText("OH")).toBeInTheDocument();
  });

  it("a row can be added and removed; Cancel keeps the table as it was", async () => {
    vi.spyOn(api, "getPaperRgroups").mockResolvedValue(list(true, extraction()));
    const put = vi.spyOn(api, "putRgroupRows");
    show();
    await screen.findByRole("table");
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.click(screen.getByRole("button", { name: "Add row" }));
    expect(screen.getAllByLabelText(/^Compound/)).toHaveLength(3);
    fireEvent.click(screen.getByRole("button", { name: "Remove 3a" }));
    expect(screen.getAllByLabelText(/^Compound/)).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(put).not.toHaveBeenCalled();
    expect(within(screen.getByRole("table")).getByText("3a")).toBeInTheDocument();
  });

  it("Edit waits until the rows are in (no empty table from an early click)", async () => {
    let answer!: (l: RgroupList) => void;
    vi.spyOn(api, "getPaperRgroups").mockReturnValue(new Promise((r) => (answer = r)));
    show();
    const edit = await screen.findByRole("button", { name: "Edit" });
    expect(edit).toBeDisabled();
    await act(async () => answer(list(true, extraction())));
    await waitFor(() => expect(screen.getByRole("button", { name: "Edit" })).toBeEnabled());
  });

  it("an edited table with every row deleted says so, not 'none found'", async () => {
    vi.spyOn(api, "getPaperRgroups").mockResolvedValue(list(true, extraction()));
    vi.spyOn(api, "getRgroupRows").mockResolvedValue({ rows: [], edited: true });
    show();
    expect(await screen.findByText("Every row was deleted. Reset brings back the reading.")).toBeInTheDocument();
    expect(screen.queryByText("No R-group definitions found on the page.")).toBeNull();
    expect(screen.queryByRole("button", { name: BUILD })).toBeNull();
  });

  it("a save refused for a redrawn box drops the draft and reads the rows and the paper again", async () => {
    vi.spyOn(api, "getPaperRgroups").mockResolvedValue(list(true, extraction()));
    vi.spyOn(api, "putRgroupRows").mockRejectedValue(new ApiError(409, "box_changed"));
    const getPaper = vi.spyOn(api, "getPaper").mockResolvedValue({} as never);
    show();
    await screen.findByRole("table");
    await waitFor(() => expect(screen.getByRole("button", { name: "Edit" })).toBeEnabled());
    vi.mocked(api.getRgroupRows).mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/This box was redrawn meanwhile/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull(); // the draft is gone
    await waitFor(() => expect(api.getRgroupRows).toHaveBeenCalled()); // read again
    void getPaper;
  });

  it("Build sends the box the card shows", async () => {
    vi.spyOn(api, "getPaperRgroups").mockResolvedValue(list(true, extraction()));
    const build = vi
      .spyOn(api, "buildStructures")
      .mockResolvedValue({ built: 1, kept: 0, removed: 0, failures: [] });
    vi.spyOn(api, "getPaper").mockResolvedValue({} as never);
    show();
    fireEvent.click(await screen.findByRole("button", { name: BUILD }));
    await waitFor(() => expect(build).toHaveBeenCalledWith(SEG, [1, 2, 30, 40]));
  });

  it("edited rows show as such and can be reset to the reading", async () => {
    vi.spyOn(api, "getPaperRgroups").mockResolvedValue(list(true, extraction()));
    vi.spyOn(api, "getRgroupRows").mockResolvedValue({
      rows: [{ compound: "9z", groups: { R1: "Cl" } }],
      edited: true,
    });
    const reset = vi.spyOn(api, "resetRgroupRows").mockResolvedValue(undefined);
    show();
    expect(await screen.findByText("9z")).toBeInTheDocument();
    expect(screen.getByText("Edited")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    await waitFor(() => expect(reset).toHaveBeenCalledWith(SEG, [1, 2, 30, 40]));
    expect(await screen.findByText("3a")).toBeInTheDocument();
  });

  it("with no reading, rows typed by hand can be built", async () => {
    vi.spyOn(api, "getPaperRgroups").mockResolvedValue(list(false));
    vi.spyOn(api, "putRgroupRows").mockImplementation((_s, rows) => Promise.resolve({ rows, edited: true }));
    show();
    await waitFor(() => expect(screen.getByRole("button", { name: "Edit" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.click(screen.getByRole("button", { name: "Add row" }));
    fireEvent.change(screen.getByLabelText("Compound 1"), { target: { value: "5" } });
    fireEvent.change(screen.getByLabelText("R1 of 5"), { target: { value: "Me" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("button", { name: BUILD })).toBeInTheDocument();
  });

  it("failureText", () => {
    expect(failureText({ compound: "3c", reason: "no value for R2" })).toBe("3c: no value for R2");
  });
});

