// Curator test 2026-11-30: "In COCONUT?" looks a structure up by its InChIKey through the MARCUS
// relay: the full key first (the exact molecule), then its first block (the same skeleton, other
// stereo). At most 6 searches a minute from one browser.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  coconutByInchikey,
  coconutCompoundUrl,
  resetCoconutChecks,
  SEARCHES_PER_MINUTE,
} from "./coconutInchikey";

const KEY = "RYYVLZVUVIJVGH-UHFFFAOYSA-N";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}
const hits = (...ids: string[]) => json({ data: { data: ids.map((identifier) => ({ identifier })) } });
const queries = (f: ReturnType<typeof vi.fn>) =>
  f.mock.calls.map(([, init]) => JSON.parse((init as RequestInit).body as string) as { type: string; query: string });

beforeEach(() => resetCoconutChecks());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("coconutByInchikey", () => {
  it("an exact hit takes one search by the full key", async () => {
    const f = vi.fn().mockResolvedValue(hits("CNP0228556.0"));
    vi.stubGlobal("fetch", f);
    expect(await coconutByInchikey(KEY)).toEqual({ kind: "exact", ids: ["CNP0228556.0"] });
    expect(queries(f)).toEqual([{ type: "inchikey", query: KEY, limit: 5, page: 1, offset: 0 }]);
    expect(f.mock.calls[0]![0]).toBe("/api/v2/coconut/search");
  });

  it("no exact hit: the first block finds the same skeleton", async () => {
    const f = vi.fn().mockResolvedValueOnce(hits()).mockResolvedValueOnce(hits("CNP1", "CNP2"));
    vi.stubGlobal("fetch", f);
    expect(await coconutByInchikey(KEY)).toEqual({ kind: "skeleton", ids: ["CNP1", "CNP2"] });
    expect(queries(f).map((q) => q.query)).toEqual([KEY, "RYYVLZVUVIJVGH"]);
  });

  it("neither: not in COCONUT", async () => {
    vi.stubGlobal("fetch", vi.fn().mockImplementation(() => Promise.resolve(hits()))); // a fresh body each time
    expect(await coconutByInchikey(KEY)).toEqual({ kind: "none" });
  });

  it("an error or a 429 is null (never 'not in COCONUT'), and is not remembered", async () => {
    const f = vi.fn().mockResolvedValueOnce(json({ message: "Too Many" }, 429)).mockResolvedValueOnce(hits("CNP9"));
    vi.stubGlobal("fetch", f);
    expect(await coconutByInchikey(KEY)).toBeNull();
    expect(await coconutByInchikey(KEY)).toEqual({ kind: "exact", ids: ["CNP9"] });
  });

  it("an answer is remembered for the session: no second search for one key", async () => {
    const f = vi.fn().mockResolvedValue(hits("CNP0228556.0"));
    vi.stubGlobal("fetch", f);
    await coconutByInchikey(KEY);
    await coconutByInchikey(KEY);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("the 6th search in a minute waits for the first to be a minute old", async () => {
    vi.useFakeTimers();
    const f = vi.fn().mockImplementation(() => Promise.resolve(hits("CNP1")));
    vi.stubGlobal("fetch", f);
    expect(SEARCHES_PER_MINUTE).toBe(5);
    const keys = Array.from({ length: 6 }, (_, i) => `KEY${String(i).padStart(11, "A")}-UHFFFAOYSA-N`);
    const done = keys.map((k) => coconutByInchikey(k));
    await vi.advanceTimersByTimeAsync(1000);
    expect(f).toHaveBeenCalledTimes(5);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(f).toHaveBeenCalledTimes(6);
    await Promise.all(done);
  });

  it("searches made in another tab count (one budget per browser)", async () => {
    vi.useFakeTimers();
    const now = Date.now();
    localStorage.setItem("marcus.coconutSearches", JSON.stringify([now, now, now, now, now]));
    const f = vi.fn().mockImplementation(() => Promise.resolve(hits("CNP1")));
    vi.stubGlobal("fetch", f);
    const done = coconutByInchikey(KEY);
    await vi.advanceTimersByTimeAsync(1000);
    expect(f).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(f).toHaveBeenCalledTimes(1);
    await done;
    localStorage.removeItem("marcus.coconutSearches");
  });

  it("an answer of a shape COCONUT never gives is a failed check, not 'not in COCONUT'", async () => {
    vi.stubGlobal("fetch", vi.fn().mockImplementation(() => Promise.resolve(json({ message: "maintenance" }))));
    expect(await coconutByInchikey(KEY)).toBeNull();
  });

  it("with storage blocked, the tab keeps its own count", async () => {
    vi.useFakeTimers();
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    const f = vi.fn().mockImplementation(() => Promise.resolve(hits("CNP1")));
    vi.stubGlobal("fetch", f);
    const keys = Array.from({ length: 6 }, (_, i) => `KEY${String(i).padStart(11, "B")}-UHFFFAOYSA-N`);
    const done = keys.map((k) => coconutByInchikey(k));
    await vi.advanceTimersByTimeAsync(1000);
    expect(f).toHaveBeenCalledTimes(5);
    await vi.advanceTimersByTimeAsync(61_000);
    await Promise.all(done);
    vi.restoreAllMocks();
  });

  it("a check given up while it waits for its turn sends nothing", async () => {
    vi.useFakeTimers();
    const now = Date.now();
    localStorage.setItem("marcus.coconutSearches", JSON.stringify([now, now, now, now, now]));
    const f = vi.fn().mockImplementation(() => Promise.resolve(hits("CNP1")));
    vi.stubGlobal("fetch", f);
    const stop = new AbortController();
    const done = coconutByInchikey(KEY, stop.signal);
    await vi.advanceTimersByTimeAsync(1000);
    stop.abort();
    await vi.advanceTimersByTimeAsync(61_000);
    expect(await done).toBeNull();
    expect(f).not.toHaveBeenCalled();
    localStorage.removeItem("marcus.coconutSearches");
  });

  it("links a COCONUT compound page", () => {
    expect(coconutCompoundUrl("CNP0228556.0")).toBe("https://coconut.naturalproducts.net/compounds/CNP0228556.0");
  });
});
