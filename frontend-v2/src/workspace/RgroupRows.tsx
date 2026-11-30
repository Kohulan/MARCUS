// A scaffold's R-group rows, read by the local R-group model (by itself once the scaffold and the
// page's text are read, or by hand): its progress or failure, the rows as a table (one row per
// compound, one column per label), then a small action (Run again).
// Every value is model text: rendered as React text only, and marked as output to check.
import { useQueryClient } from "@tanstack/react-query";
import { useContext, useState } from "react";
import { api, errorText, isBoxChanged } from "../api/client";
import { keys, refreshPaper } from "../api/queries";
import type { BuildFailure, RgroupRow } from "../api/types";
import { GlassButton } from "../ui/GlassButton";
import {
  compoundCount,
  isRgroupActive,
  RGROUP_NOTE,
  rgroupFailure,
  rgroupProgress,
  UNLABELLED,
} from "./rgroups";
import { BUILD, COULD_NOT_BUILD, READINGS_DIFFER, failureText } from "./built";
import { ENGINES } from "../api/engines";
import { RgroupPaper, useEditedRows, useRgroupReading } from "./useRgroupRows";
import "./rgroupRows.css";

type Props = {
  /** The prediction the rows belong to (the scaffold shown). */
  predictionId: string;
  /** The scaffold's segment: "Build structures" builds its rows (Markush Phase 3). */
  segmentId: string;
  /** The rows its last build could not build, with the reason (null: never built). */
  failures?: BuildFailure[] | null;
  /** Its R-group labels: the columns until the server names its own. */
  labels: readonly string[];
  /** "[03]": names the table for a screen reader. */
  tag: string;
  /** The card's size: the table scrolls inside a short box. */
  compact?: boolean;
  /** The scaffold's box: an edit from a card showing a box redrawn since is refused. */
  box?: readonly number[] | null;
};

const cell = (row: RgroupRow, label: string): string =>
  Object.hasOwn(row.groups, label) ? (row.groups[label] ?? "") : "";

/** The columns: the reading's (or the drawing's) labels, then any other label a row has. */
function columnsOf(base: readonly string[], rows: readonly RgroupRow[]): string[] {
  const out = [...base];
  for (const row of rows) for (const label of Object.keys(row.groups)) if (!out.includes(label)) out.push(label);
  return out;
}

/** The rows to save: trimmed, empty values left out, wholly empty rows dropped. */
function cleanRows(rows: readonly RgroupRow[]): RgroupRow[] {
  return rows
    .map((r) => ({
      compound: r.compound.trim(),
      groups: Object.fromEntries(
        Object.entries(r.groups)
          .map(([k, v]) => [k, v.trim()] as const)
          .filter(([, v]) => v !== ""),
      ),
    }))
    .filter((r) => r.compound !== "" || Object.keys(r.groups).length > 0);
}

/** Nothing where the deployment cannot read R-groups and nothing was read before. */
export default function RgroupRows({
  predictionId,
  segmentId,
  failures = null,
  labels,
  tag,
  compact = false,
  box = null,
}: Props) {
  const { available, loaded, extraction, pending, start } = useRgroupReading(predictionId);
  // the curator's own rows (curator test 2026-11-30): shown over the reading's, built first
  const { edited, loaded: editedLoaded, save, reset } = useEditedRows(segmentId, box);
  const [draft, setDraft] = useState<RgroupRow[] | null>(null);
  const [saving, setSaving] = useState(false);
  const client = useQueryClient();
  const paperId = useContext(RgroupPaper);
  const [starting, setStarting] = useState(false);
  const [building, setBuilding] = useState(false);
  // the engine whose reading Build used, when not the shown one (the server picked it)
  const [builtOn, setBuiltOn] = useState<string | null>(null);
  const [differ, setDiffer] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // about to start by itself: as good as queued
  const status = extraction?.status ?? (pending ? "queued" : "none");
  const read = extraction?.rows ?? null;
  const rows = edited ?? read;
  // Only unlabelled points (*): nothing the model can be asked for (the server answers 409).
  const askable = labels.some((label) => label !== UNLABELLED);
  // Edit needs no model: offered for any drawing with labels (curator test 2026-11-30)
  if (!askable && rows === null) return null;

  const active = starting || isRgroupActive(status);
  const base = extraction?.labels.length ? extraction.labels : labels.filter((l) => l !== UNLABELLED);
  const columns = columnsOf(base, draft ?? rows ?? []);

  const startEdit = () => {
    setProblem(null);
    setDraft((rows ?? []).map((r) => ({ compound: r.compound, groups: { ...r.groups } })));
  };
  const setCell = (i: number, change: (r: RgroupRow) => RgroupRow) =>
    setDraft((d) => (d ? d.map((r, k) => (k === i ? change(r) : r)) : d));
  async function saveDraft() {
    if (!draft) return;
    setProblem(null);
    setSaving(true);
    try {
      await save(cleanRows(draft));
      setDraft(null);
    } catch (err) {
      setProblem(`Not saved: ${errorText(err)}`);
      if (isBoxChanged(err)) boxChanged();
    } finally {
      setSaving(false);
    }
  }
  /** Redrawn in another tab: the table and the paper are read again; the draft was for the old crop. */
  function boxChanged() {
    setDraft(null);
    void client.invalidateQueries({ queryKey: keys.rgroupRows(segmentId) });
    if (paperId !== null) refreshPaper(client, paperId);
  }

  async function resetRows() {
    setProblem(null);
    try {
      await reset();
    } catch (err) {
      setProblem(`Not reset: ${errorText(err)}`);
      if (isBoxChanged(err)) boxChanged();
    }
  }

  async function run() {
    setProblem(null);
    setStarting(true);
    try {
      await start(rows !== null);
    } catch (err) {
      setProblem(`Not started: ${errorText(err, "starts")}`);
    } finally {
      setStarting(false);
    }
  }

  async function build() {
    setProblem(null);
    setBuilding(true);
    try {
      const out = await api.buildStructures(segmentId, box);
      setBuiltOn(out.scaffold_engine ?? null);
      setDiffer(out.readings_differ === true);
      if (paperId !== null) refreshPaper(client, paperId);
    } catch (err) {
      setProblem(`Not built: ${errorText(err)}`);
      if (isBoxChanged(err)) boxChanged();
    } finally {
      setBuilding(false);
    }
  }
  // a placeholder without a label (*) can never be built (marcus.core.enumeration)
  const buildable =
    askable && !active && draft === null && rows !== null && rows.length > 0 && (edited !== null || status === "done");

  const action = rows !== null ? "Run again" : status === "failed" ? "Try again" : "Extract R-groups";
  const said = active
    ? rgroupProgress(status === "none" ? "queued" : status)
    : status === "done" && rows !== null
      ? `R-groups read: ${compoundCount(rows.length)}`
      : status === "failed"
        ? rgroupFailure(extraction?.error ?? null)
        : "";

  return (
    <section className={compact ? "rg rg--compact" : "rg"} aria-label={`R-groups of ${tag}`}>
      {draft !== null && (
        <div className="rg__scroll" role="region" aria-label={`R-group table of ${tag}`} tabIndex={0}>
          <table className="specimen rg__table rg__table--edit">
            <caption className="specimen__head rg__caption">Edit the rows</caption>
            <thead>
              <tr>
                <th scope="col">Compound</th>
                {columns.map((label) => (
                  <th key={label} scope="col">
                    {label}
                  </th>
                ))}
                <th scope="col">
                  <span className="visually-hidden">Remove</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {draft.map((row, i) => {
                const name = row.compound.trim() || `row ${i + 1}`;
                return (
                  <tr key={i}>
                    <th scope="row">
                      <input
                        className="rg__input"
                        aria-label={`Compound ${i + 1}`}
                        value={row.compound}
                        onChange={(e) => setCell(i, (r) => ({ ...r, compound: e.target.value }))}
                      />
                    </th>
                    {columns.map((label) => (
                      <td key={label}>
                        <input
                          className="rg__input"
                          aria-label={`${label} of ${name}`}
                          value={cell(row, label)}
                          onChange={(e) =>
                            setCell(i, (r) => ({ ...r, groups: { ...r.groups, [label]: e.target.value } }))
                          }
                        />
                      </td>
                    ))}
                    <td>
                      <button
                        type="button"
                        className="rg__remove"
                        aria-label={`Remove ${name}`}
                        onClick={() => setDraft((d) => (d ? d.filter((_, k) => k !== i) : d))}
                      >
                        ×
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {draft === null && rows !== null && rows.length > 0 && (
        <div
          className="rg__scroll"
          role="region"
          aria-label={`R-group table of ${tag}`}
          tabIndex={0}
        >
          <table className="specimen rg__table">
            <caption className="specimen__head rg__caption">
              {edited !== null ? <span className="rg__edited">Edited</span> : RGROUP_NOTE}
            </caption>
            <thead>
              <tr>
                <th scope="col">Compound</th>
                {columns.map((label) => (
                  <th key={label} scope="col">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => (
                <tr key={`${i}:${row.compound}`}>
                  <th scope="row">{row.compound}</th>
                  {columns.map((label) => (
                    <td key={label}>{cell(row, label)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {draft === null && rows !== null && rows.length === 0 && (
        <p className="rg__note">
          {edited !== null
            ? "Every row was deleted. Reset brings back the reading."
            : "No R-group definitions found on the page."}
        </p>
      )}
      {rows !== null && extraction?.truncated && (
        <p className="rg__note">Cut short: later rows are missing.</p>
      )}
      {builtOn !== null && (
        <p className="rg__note">{`Built on ${ENGINES.find((e) => e.value === builtOn)?.label ?? builtOn}'s reading`}</p>
      )}
      {differ && <p className="rg__note">{READINGS_DIFFER}</p>}
      {failures !== null && failures.length > 0 && (
        <div className="rg__failures">
          <p className="rg__note">{COULD_NOT_BUILD}</p>
          <ul className="rg__failed">
            {failures.map((f, i) => (
              <li key={`${i}:${f.compound}`}>{failureText(f)}</li>
            ))}
          </ul>
        </div>
      )}
      {status === "failed" && !active && (
        <p className="rg__problem">{rgroupFailure(extraction?.error ?? null)}</p>
      )}
      <div className="rg__bar">
        {draft !== null ? (
          <>
            <GlassButton
              tint="clear"
              size="sm"
              onClick={() => setDraft((d) => [...(d ?? []), { compound: "", groups: {} }])}
            >
              Add row
            </GlassButton>
            <GlassButton tint="green" size="sm" disabled={saving} onClick={() => void saveDraft()}>
              Save
            </GlassButton>
            <GlassButton tint="clear" size="sm" onClick={() => setDraft(null)}>
              Cancel
            </GlassButton>
          </>
        ) : active ? (
          <span className="state badge badge--dashed">
            {rgroupProgress(status === "none" ? "queued" : status)}
          </span>
        ) : (
          <>
            {buildable && (
              <GlassButton tint="orange" size="sm" disabled={building} onClick={() => void build()}>
                {BUILD}
              </GlassButton>
            )}
            {askable && (
              <GlassButton tint="clear" size="sm" disabled={!loaded || !editedLoaded} onClick={startEdit}>
                Edit
              </GlassButton>
            )}
            {edited !== null && (
              <GlassButton tint="clear" size="sm" onClick={() => void resetRows()}>
                Reset
              </GlassButton>
            )}
            {available && askable && (
              <GlassButton tint="clear" size="sm" onClick={() => void run()}>
                {action}
              </GlassButton>
            )}
          </>
        )}
      </div>
      {problem !== null && (
        <p className="rg__problem" role="alert">
          {problem}
        </p>
      )}
      <p className="visually-hidden" role="status" aria-live="polite">
        {said}
      </p>
    </section>
  );
}
