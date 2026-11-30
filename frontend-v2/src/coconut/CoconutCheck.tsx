// "In COCONUT?" for one structure (curator test 2026-11-30): on a click, a search by its InChIKey
// (lookup/coconutInchikey); the answer shows as a link to the COCONUT compound, "Same skeleton"
// (another stereo), or "Not in COCONUT". A failed search never reads as "not there": it says
// so and can be tried again. An answer found elsewhere (another card, Check all) shows at once.
import { useState, useSyncExternalStore } from "react";
import {
  coconutByInchikey,
  coconutCompoundUrl,
  knownHit,
  onCoconutHit,
} from "../lookup/coconutInchikey";

export default function CoconutCheck({ inchikey, tag }: { inchikey: string | null | undefined; tag: string }) {
  const hit = useSyncExternalStore(onCoconutHit, () => (inchikey ? knownHit(inchikey) : undefined));
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  if (!inchikey) return null;
  if (hit) {
    if (hit.kind === "none") return <span className="coconut-check coconut-check--none">Not in COCONUT</span>;
    const id = hit.ids[0]!;
    const word = hit.kind === "exact" ? "In COCONUT" : "Same skeleton";
    return (
      <a
        className={`coconut-check coconut-check--${hit.kind}`}
        href={coconutCompoundUrl(id)}
        target="_blank"
        rel="noopener noreferrer"
      >
        {`${word}: ${id}`}
      </a>
    );
  }
  const check = async () => {
    setBusy(true);
    setFailed(false);
    const answer = await coconutByInchikey(inchikey);
    setBusy(false);
    if (answer === null) setFailed(true);
  };
  const text = busy ? "Checking…" : failed ? "Check failed, try again" : "In COCONUT?";
  return (
    <button
      type="button"
      className="coconut-check coconut-check--ask"
      aria-label={`${text} ${tag}`}
      disabled={busy}
      onClick={() => void check()}
    >
      {text}
    </button>
  );
}
