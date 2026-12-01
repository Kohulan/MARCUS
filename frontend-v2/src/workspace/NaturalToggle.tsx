// The curator's mark on a structure (curator test 2026-11-30): Natural or Synthetic, two toggle
// buttons; a click on the pressed one clears it. Saved on its own (PUT /segments/{id}/natural),
// shown at once and taken back when the save fails. Synthetic structures start left out of a
// COCONUT send.
import { QueryClientContext } from "@tanstack/react-query";
import { useContext, useEffect, useState } from "react";
import { api, errorText, isBoxChanged } from "../api/client";
import { keys, refreshPaper } from "../api/queries";
import type { PaperDetail } from "../api/types";
import { useToast } from "../ui/Toasts";
import "./natural.css";

export default function NaturalToggle({
  paperId,
  segmentId,
  natural,
  tag,
  box = null,
}: {
  paperId: string;
  segmentId: string;
  natural: boolean | null | undefined;
  tag: string;
  /** The box the card shows: a redraw in another tab since is refused (box_changed). */
  box?: readonly number[] | null;
}) {
  // the paper's cache when there is one (the side form also renders outside the workspace)
  const client = useContext(QueryClientContext);
  const toast = useToast();
  const [shown, setShown] = useState<boolean | null>(natural ?? null);
  useEffect(() => setShown(natural ?? null), [natural]);

  const pick = (value: boolean) => {
    const before = shown;
    const next = shown === value ? null : value;
    setShown(next);
    api.putNatural(segmentId, next, box).then(
      () =>
        client?.setQueryData<PaperDetail>(keys.paper(paperId), (old) =>
          old
            ? { ...old, segments: old.segments.map((s) => (s.id === segmentId ? { ...s, natural: next } : s)) }
            : old,
        ),
      (err: unknown) => {
        setShown(before);
        toast(`Not saved: ${errorText(err)}`, "error");
        if (client && isBoxChanged(err)) refreshPaper(client, paperId);
      },
    );
  };

  return (
    <span className="natural-toggle" role="group" aria-label={`Natural product ${tag}`}>
      <button
        type="button"
        className="natural-toggle__btn"
        aria-pressed={shown === true}
        aria-label={`Natural ${tag}`}
        onClick={() => pick(true)}
      >
        Natural
      </button>
      <button
        type="button"
        className="natural-toggle__btn"
        aria-pressed={shown === false}
        aria-label={`Synthetic ${tag}`}
        onClick={() => pick(false)}
      >
        Synthetic
      </button>
    </span>
  );
}
