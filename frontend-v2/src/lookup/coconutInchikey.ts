// "In COCONUT?" for one structure (curator test 2026-11-30): a search by InChIKey through the
// MARCUS relay, no login (the same route as the DOI count, coconutDoi). The full key finds the
// exact molecule; when it finds nothing, the first block (14 letters: the connectivity) finds
// the same skeleton with other stereo. Answers are kept for the session. At most
// SEARCHES_PER_MINUTE searches a minute leave this browser: the relay allows 10 a minute per
// client and 20 for everyone, and the DOI count shares them. Any failure (a 429, a timeout) is
// null, never "not in COCONUT", and is not kept.
import { fetchJson } from "./fetchJson";
import { identifier, rows, SEARCH } from "./coconutDoi";

export type CoconutHit = { kind: "exact" | "skeleton"; ids: string[] } | { kind: "none" };

export const SEARCHES_PER_MINUTE = 6;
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
const stamps: number[] = [];
let queue: Promise<void> = Promise.resolve();

/** For tests: forget the answers and the searches made. */
export function resetCoconutChecks(): void {
  known.clear();
  told();
  stamps.length = 0;
  queue = Promise.resolve();
}

/** Waits until one more search fits in the last minute's budget, and books it. In order. */
function slot(): Promise<void> {
  const mine = queue.then(async () => {
    for (;;) {
      const now = Date.now();
      while (stamps.length > 0 && now - stamps[0]! >= WINDOW_MS) stamps.shift();
      if (stamps.length < SEARCHES_PER_MINUTE) {
        stamps.push(now);
        return;
      }
      await new Promise((r) => setTimeout(r, WINDOW_MS - (now - stamps[0]!)));
    }
  });
  queue = mine.catch(() => undefined);
  return mine;
}

/** The COCONUT ids an InChIKey search finds; null when it failed. */
async function search(query: string, signal?: AbortSignal): Promise<string[] | null> {
  await slot();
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
  if (body === undefined) return null;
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
