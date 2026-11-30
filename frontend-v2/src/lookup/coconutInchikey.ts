// "In COCONUT?" for one structure (curator test 2026-11-30): a search by InChIKey through the
// MARCUS relay, no login (the same route as the DOI count, coconutDoi). The full key finds the
// exact molecule; when it finds nothing, the first block (14 letters: the connectivity) finds
// the same skeleton with other stereo. Answers are kept for the session. At most
// SEARCHES_PER_MINUTE searches a minute leave this browser (all tabs): the relay allows 10 a minute per
// client and 20 for everyone, and the DOI count shares them. Any failure (a 429, a timeout) is
// null, never "not in COCONUT", and is not kept.
import { fetchJson } from "./fetchJson";
import { identifier, isSearchAnswer, rows, SEARCH } from "./coconutDoi";

export type CoconutHit = { kind: "exact" | "skeleton"; ids: string[] } | { kind: "none" };

// One budget for the browser, all its tabs (localStorage): the relay allows 10 a minute per
// client and 20 for everyone, and the DOI count uses it too.
export const SEARCHES_PER_MINUTE = 5;
const STAMPS_KEY = "marcus.coconutSearches";
const WINDOW_MS = 60_000;

const known = new Map<string, CoconutHit>();
const listeners = new Set<() => void>();
const told = () => listeners.forEach((l) => l());

/** The answer already found for a key (any card, form or row asked); undefined: not asked. */
export function knownHit(key: string): CoconutHit | undefined {
  return known.get(key);
}

/** Calls `listener` whenever a new answer is kept; returns the unsubscribe. */
export function onCoconutHit(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
// the searches this tab made, when storage is blocked (private windows)
let local: number[] = [];

function readStamps(now: number): number[] {
  let all = local;
  try {
    const raw = JSON.parse(localStorage.getItem(STAMPS_KEY) ?? "[]") as unknown;
    if (Array.isArray(raw)) all = raw.filter((v): v is number => typeof v === "number");
  } catch {
    // storage blocked or bad: this tab's own count
  }
  return all.filter((t) => now - t < WINDOW_MS).sort((a, b) => a - b);
}

function writeStamps(stamps: number[]): void {
  local = stamps;
  try {
    localStorage.setItem(STAMPS_KEY, JSON.stringify(stamps));
  } catch {
    // storage blocked: kept in this tab only
  }
}
let queue: Promise<void> = Promise.resolve();

/** For tests: forget the answers and the searches made. */
export function resetCoconutChecks(): void {
  known.clear();
  told();
  local = [];
  try {
    localStorage.removeItem(STAMPS_KEY);
  } catch {
    // storage blocked
  }
  queue = Promise.resolve();
}

/** Books one search in the browser's budget when it fits: 0, else how long to wait (ms). The
 *  read and the write happen under one Web Lock where the browser has them, so two tabs never
 *  both take the last place; a little jitter keeps tabs that wait on one stamp apart. */
async function claim(): Promise<number> {
  const book = () => {
    const now = Date.now();
    const stamps = readStamps(now);
    if (stamps.length < SEARCHES_PER_MINUTE) {
      writeStamps([...stamps, now]);
      return 0;
    }
    return WINDOW_MS - (now - stamps[0]!) + 50 + Math.floor(Math.random() * 250);
  };
  const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
  return locks?.request ? locks.request("marcus-coconut-searches", book) : book();
}

/** Waits until one more search fits in the last minute's budget, and books it. In order. A
 *  check given up meanwhile (`signal`) books nothing and rejects. */
function slot(signal?: AbortSignal): Promise<void> {
  const mine = queue.then(async () => {
    for (;;) {
      if (signal?.aborted) throw new DOMException("given up", "AbortError");
      const wait = await claim();
      if (wait === 0) return;
      await new Promise((r) => setTimeout(r, wait));
    }
  });
  queue = mine.catch(() => undefined);
  return mine;
}

/** The COCONUT ids an InChIKey search finds; null when it failed. */
async function search(query: string, signal?: AbortSignal): Promise<string[] | null> {
  try {
    await slot(signal);
  } catch {
    return null; // given up while waiting
  }
  let body: unknown;
  try {
    body = await fetchJson(
      SEARCH,
      {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ type: "inchikey", query, limit: 5, page: 1, offset: 0 }),
      },
      signal,
    );
  } catch {
    return null;
  }
  if (body === undefined || !isSearchAnswer(body)) return null;
  const ids: string[] = [];
  for (const row of rows(body)) {
    const id = identifier(row);
    if (id !== null && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

/** Whether COCONUT holds the molecule of this InChIKey: exact, same skeleton, none; null: failed. */
export async function coconutByInchikey(key: string, signal?: AbortSignal): Promise<CoconutHit | null> {
  const seen = known.get(key);
  if (seen) return seen;
  const exact = await search(key, signal);
  if (exact === null) return null;
  let hit: CoconutHit;
  if (exact.length > 0) hit = { kind: "exact", ids: exact };
  else {
    const skeleton = await search(key.slice(0, 14), signal);
    if (skeleton === null) return null;
    hit = skeleton.length > 0 ? { kind: "skeleton", ids: skeleton } : { kind: "none" };
  }
  known.set(key, hit);
  told();
  return hit;
}

export function coconutCompoundUrl(id: string): string {
  return `https://coconut.naturalproducts.net/compounds/${encodeURIComponent(id)}`;
}
