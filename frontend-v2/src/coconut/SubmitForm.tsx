// COCONUT batch submit: a modal sheet opened from the paper ("Send N to COCONUT"). Login
// first (the curator's own COCONUT account), then the paper's fields filled once and
// inherited by every structure, a row per structure for its own values, and the results.
// Structures this browser already sent for the paper, and those whose send ended without an
// answer ("Unknown": they may be in COCONUT), are left out unless the curator ticks
// "Send again" and confirms. One submit at a time; the dialog stays open while it runs.
// Accepted structures that still have R-group placeholders are never sent: the form lists them
// under "Left out" with the reason (never dropped silently).
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { GlassButton } from "../ui/GlassButton";
import ProgressBar from "../ui/ProgressBar";
import { Modal } from "../ui/modal";
import { structureTag } from "../ui/tag";
import {
  buildReport,
  clearToken,
  getToken,
  loginEnded,
  missingFields,
  recordResults,
  sentIds,
  submitReports,
  unknownIds,
} from "./coconutApi";
import { StructureCell } from "./CoconutDrawing";
import CoconutLogin from "./CoconutLogin";
import { guardSend, heldReason, type HeldStructure } from "./held";
import { chunkNews, endNews, startNews } from "./sendNews";
import SubmitResults from "./SubmitResults";
import type { CoconutStart } from "../workspace/coconutList";
import type { SideDraft } from "./sideForm";
import type {
  OrganismDraft,
  PaperFields,
  StructureFields,
  SubmitResult,
  SubmitStructure,
} from "./types";
import "./coconut.css";
import { sameAsText } from "../workspace/duplicates";
import { coconutByInchikey, knownHit } from "../lookup/coconutInchikey";
import CoconutCheck from "./CoconutCheck";

export type SubmitFormProps = {
  /** The paper: its id keys the "already sent" record; title and DOI fill the form. */
  paper: { id: string; title: string | null; doi: string | null };
  /** The accepted structures to send, in (page, idx) order. */
  structures: SubmitStructure[];
  /**
   * Accepted structures left out because they have R-groups (coconutList). Listed with the
   * reason; the form also holds back any structure whose SMILES has a dummy atom (guardSend).
   */
  held?: HeldStructure[];
  /** Starting values for the paper's fields (for example a submission title), read once. */
  initial?: Partial<Omit<PaperFields, "organisms">>;
  /**
   * The annotation's organisms, offered as one-click suggestions (owner, 2026-11-30: the
   * organisms start empty). Live: suggestions that arrive later (the annotation ended) show.
   */
  organisms?: CoconutStart | undefined;
  /**
   * What the curator typed in each structure's side form (by segment id): its row starts from
   * it (name, structural comments, comment, organism), not from the starting values.
   */
  drafts?: ReadonlyMap<string, SideDraft> | undefined;
  onClose: () => void;
};

type Phase =
  | { kind: "form" }
  | { kind: "sending"; done: number; total: number }
  | { kind: "results"; results: SubmitResult[]; structures: SubmitStructure[] };

export const EMPTY_ORGANISM: OrganismDraft = { name: "", parts: "", location: "", ecosystems: "" };
const NO_HELD: HeldStructure[] = [];
const NO_SUGGESTIONS: OrganismDraft[] = [];

/** One organism name, as COCONUT would read it (case and outer spaces aside). */
export const sameName = (a: string, b: string) =>
  a.trim().toLowerCase() === b.trim().toLowerCase() && a.trim() !== "";
const hasOrganism = (list: OrganismDraft[], name: string) => list.some((o) => sameName(o.name, name));

function startFields(
  paper: SubmitFormProps["paper"],
  initial: Partial<PaperFields> | undefined,
): PaperFields {
  return {
    title: initial?.title ?? "",
    doi: initial?.doi ?? paper.doi ?? "",
    evidence: initial?.evidence ?? paper.title ?? "",
    comment: initial?.comment ?? "",
    organisms: [EMPTY_ORGANISM],
  };
}

/** The structures of a molecule already listed before them (sameAs names a lower number that is
 *  in the list and not marked synthetic, as a synthetic one starts left out itself): they start
 *  left out of the send. */
function laterDuplicates(structures: SubmitStructure[]): Set<string> {
  const listed = new Set(structures.filter((s) => s.natural !== false).map((s) => s.n));
  return new Set(
    structures
      .filter((s) => (s.sameAs ?? []).some((n) => n < s.n && listed.has(n)))
      .map((s) => s.segmentId),
  );
}

function startRows(
  structures: SubmitStructure[],
  drafts: ReadonlyMap<string, SideDraft> | undefined,
): Record<string, StructureFields> {
  return Object.fromEntries(
    structures.map((s) => {
      const draft = drafts?.get(s.segmentId);
      const row: StructureFields = draft
        ? { name: draft.fields.name, structuralComments: draft.fields.structuralComments }
        : { name: s.name ?? "", structuralComments: s.structuralComments ?? "" };
      // the side form's own comment and organism are this structure's own values here
      if (draft?.paper.comment.trim()) row.comment = draft.paper.comment;
      const organism = draft?.paper.organisms[0];
      if (organism?.name.trim()) row.organism = organism;
      return [s.segmentId, row];
    }),
  );
}

export default function SubmitForm({
  paper,
  structures: given,
  held: heldGiven = NO_HELD,
  initial,
  organisms: offered,
  drafts,
  onClose,
}: SubmitFormProps) {
  // Only structures without R-groups may go; the others are listed with their reason.
  const { send: structures, held: leftOut } = useMemo(
    () => guardSend(given, heldGiven),
    [given, heldGiven],
  );
  const [token, setToken] = useState<string | null>(() => getToken());
  const [fields, setFields] = useState<PaperFields>(() => startFields(paper, initial));
  const [rows, setRows] = useState(() => startRows(structures, drafts));
  const [sent, setSent] = useState<Set<string>>(() => sentIds(paper.id));
  const [unknown, setUnknown] = useState<Set<string>>(() => unknownIds(paper.id));
  const [again, setAgain] = useState<Set<string>>(() => new Set());
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  // Removed from this send by the curator (still accepted in MARCUS): never sent, never
  // checked; "Put back" returns them with what was typed. `picked`: the ticked rows.
  // a later structure of a molecule already in the list starts left out (curator test
  // 2026-11-30: duplicate warning); Put back sends it too
  // and a structure marked synthetic starts left out too
  const [removed, setRemoved] = useState<Set<string>>(
    () => new Set([...laterDuplicates(structures), ...structures.filter((s) => s.natural === false).map((s) => s.segmentId)]),
  );
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  // What Remove and Put back did, said once (their buttons go or change under the focus).
  const [said, setSaid] = useState("");
  // Where focus goes after Remove or Put back re-rendered the rows.
  const focusNext = useRef<(() => HTMLElement | null) | null>(null);
  const pickAll = useRef<HTMLInputElement>(null);
  const putBackAll = useRef<HTMLButtonElement>(null);
  const [phase, setPhase] = useState<Phase>({ kind: "form" });
  // A send's announcements (sendNews): the start, each quarter, the end; null outside a send.
  const [news, setNews] = useState<string | null>(null);
  const busy = useRef(false);
  // What the form started with, to ask before Close throws typed values away.
  const snapshot = JSON.stringify([fields, rows, [...removed].sort()]);
  const [startSnapshot] = useState(snapshot);

  const suggestions = offered?.suggestions ?? NO_SUGGESTIONS;

  function close() {
    if (busy.current) return;
    const typed = phase.kind === "form" && token !== null && snapshot !== startSnapshot;
    if (typed && !window.confirm("Close and lose what you typed?")) return;
    onClose();
  }

  // showModal focuses the first button (Close): start in the first field instead, also when
  // the form appears after the login or "Back to form". The results focus their own heading.
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (phase.kind === "form") dialog.current?.querySelector<HTMLElement>("input, textarea")?.focus();
  }, [phase.kind, token]);

  const rowOf = (id: string): StructureFields => rows[id] ?? { name: "", structuralComments: "" };
  const held = (id: string) => sent.has(id) || unknown.has(id);
  const shown = structures.filter((s) => !removed.has(s.segmentId));
  // "Check all in COCONUT" (curator test 2026-11-30): the rows still to ask, one search at a
  // time (lookup/coconutInchikey keeps to its budget); a failed one stops it
  const checkable = shown.filter((s) => s.inchikey);
  const [checking, setChecking] = useState<{ at: number; of: number } | null>(null);
  const [checkStopped, setCheckStopped] = useState(false);
  // closing the form ends Check all (no search after it is gone)
  const formOpen = useRef(true);
  const stopChecks = useRef(new AbortController());
  useEffect(() => {
    formOpen.current = true;
    const stop = new AbortController();
    stopChecks.current = stop;
    return () => {
      formOpen.current = false;
      stop.abort(); // a search still waiting for its turn is not sent
    };
  }, []);
  async function checkAll() {
    setCheckStopped(false);
    const todo = checkable.filter((s) => !knownHit(s.inchikey!));
    for (let i = 0; i < todo.length && formOpen.current; i++) {
      setChecking({ at: i + 1, of: todo.length });
      if ((await coconutByInchikey(todo[i]!.inchikey!, stopChecks.current.signal)) === null) {
        if (formOpen.current) setCheckStopped(true);
        break;
      }
    }
    if (formOpen.current) setChecking(null);
  }
  const gone = structures.filter((s) => removed.has(s.segmentId));
  const toSend = shown.filter((s) => !held(s.segmentId) || again.has(s.segmentId));
  const pickedShown = shown.filter((s) => picked.has(s.segmentId));
  const allPicked = shown.length > 0 && pickedShown.length === shown.length;
  const unnamed = toSend.filter((s) => !rowOf(s.segmentId).name.trim()).length;
  const missing = missingFields(
    fields,
    toSend.map((s) => rowOf(s.segmentId)),
  );
  const problem =
    structures.length > 0 && shown.length === 0
      ? "Every structure is removed: put one back to send"
      : missing.length > 0
      ? `Fill in ${missing.join(", ")}`
      : unnamed > 0
        ? `${unnamed} ${unnamed === 1 ? "structure needs" : "structures need"} a name`
        : null;
  const sending = phase.kind === "sending";
  const canSend = toSend.length > 0 && problem === null && !sending && token !== null;

  useEffect(() => {
    if (pickAll.current) pickAll.current.indeterminate = pickedShown.length > 0 && !allPicked;
  });
  useEffect(() => {
    const target = focusNext.current;
    if (!target) return;
    focusNext.current = null;
    target()?.focus();
  });

  const tagsOf = (list: SubmitStructure[]) => list.map((s) => structureTag(s.n)).join(", ");

  function removePicked() {
    if (pickedShown.length === 0) return;
    const ids = new Set(pickedShown.map((s) => s.segmentId));
    setRemoved((r) => new Set([...r, ...ids]));
    setPicked(new Set());
    setSaid(`Removed ${tagsOf(pickedShown)} from this send`);
    focusNext.current =
      shown.length > ids.size ? () => pickAll.current : () => putBackAll.current;
  }

  function putBack(list: SubmitStructure[]) {
    const ids = new Set(list.map((s) => s.segmentId));
    setRemoved((r) => new Set([...r].filter((id) => !ids.has(id))));
    setSaid(`Put back ${tagsOf(list)}`);
    const one = list.length === 1 ? list[0]!.segmentId : null;
    focusNext.current = () =>
      (one && document.getElementById(`coconut-pick-${one}`)) || pickAll.current;
  }

  function setPaper<K extends keyof PaperFields>(key: K, value: PaperFields[K]) {
    setFields((f) => ({ ...f, [key]: value }));
  }

  function setOrganism(i: number, change: Partial<OrganismDraft>) {
    setFields((f) => ({
      ...f,
      organisms: f.organisms.map((o, j) => (j === i ? { ...o, ...change } : o)),
    }));
  }

  // A suggestion fills the first unnamed organism, else comes as a new one; picked again, it goes.
  function pickPaperOrganism(o: OrganismDraft) {
    setFields((f) => {
      if (hasOrganism(f.organisms, o.name)) {
        const rest = f.organisms.filter((x) => !sameName(x.name, o.name));
        return { ...f, organisms: rest.length > 0 ? rest : [EMPTY_ORGANISM] };
      }
      const free = f.organisms.findIndex((x) => !x.name.trim());
      const organisms =
        free === -1 ? [...f.organisms, o] : f.organisms.map((x, i) => (i === free ? o : x));
      return { ...f, organisms };
    });
  }

  function setRow(id: string, change: Partial<StructureFields>) {
    setRows((r) => ({ ...r, [id]: { name: "", structuralComments: "", ...r[id], ...change } }));
  }

  function setRowOrganism(id: string, change: Partial<OrganismDraft>) {
    setRows((r) => {
      const cur = r[id] ?? { name: "", structuralComments: "" };
      return {
        ...r,
        [id]: { ...cur, organism: { ...(cur.organism ?? EMPTY_ORGANISM), ...change } },
      };
    });
  }

  function toggle(set: Set<string>, id: string, on: boolean): Set<string> {
    const next = new Set(set);
    if (on) next.add(id);
    else next.delete(id);
    return next;
  }

  function sendAgain(id: string, on: boolean) {
    const ask = sent.has(id)
      ? "This structure is already in COCONUT. Send it again?"
      : "COCONUT may already have this structure. Check COCONUT first. Send it again?";
    if (on && !window.confirm(ask)) return;
    setAgain((a) => toggle(a, id, on));
  }

  async function send() {
    if (busy.current || !canSend || token === null) return;
    busy.current = true;
    const list = toSend;
    const items = list.map((s) => ({
      segmentId: s.segmentId,
      report: buildReport(fields, s, rowOf(s.segmentId)),
    }));
    setPhase({ kind: "sending", done: 0, total: items.length });
    setNews(startNews(items.length));
    let before = 0;
    const results = await submitReports(token, items, (done, total, chunk) => {
      const said = chunkNews(before, done, total);
      before = done;
      if (said) setNews(said);
      const { ok, lost } = recordResults(paper.id, chunk);
      setSent((s) => new Set([...s, ...ok]));
      setUnknown((u) => new Set([...u].filter((id) => !ok.includes(id)).concat(lost)));
      setPhase({ kind: "sending", done, total });
    });
    if (loginEnded(results)) setToken(null);
    setAgain(new Set());
    busy.current = false;
    setPhase({ kind: "results", results, structures: list });
    setNews(endNews(results.filter((r) => r.ok).length, results.length));
  }

  function logOut() {
    clearToken();
    setToken(null);
  }

  let body;
  if (phase.kind === "results") {
    body = (
      <SubmitResults
        structures={phase.structures}
        results={phase.results}
        onBack={() => {
          setNews(null);
          setPhase({ kind: "form" });
        }}
        onClose={close}
      />
    );
  } else if (token === null) {
    body = (
      <div className="coconut__login">
        <CoconutLogin onLoggedIn={setToken} />
      </div>
    );
  } else {
    body = (
      // Enter in a field never sends: only the button does.
      <form className="coconut__form" onSubmit={(e) => e.preventDefault()}>
        <div className="coconut__columns">
          <fieldset className="coconut-paper" disabled={sending}>
            <legend className="coconut-paper__legend">Paper</legend>
            <Field id="coconut-title" label="Title" required>
              <input
                id="coconut-title"
                className="coconut-input"
                aria-required="true"
                value={fields.title}
                onChange={(e) => setPaper("title", e.target.value)}
              />
            </Field>
            <Field id="coconut-doi" label="DOI" required>
              <input
                id="coconut-doi"
                className="coconut-input coconut-input--mono"
                aria-required="true"
                value={fields.doi}
                onChange={(e) => setPaper("doi", e.target.value)}
                spellCheck={false}
              />
            </Field>
            <Field id="coconut-evidence" label="Evidence" required>
              <textarea
                id="coconut-evidence"
                className="coconut-input coconut-input--area"
                aria-required="true"
                rows={3}
                value={fields.evidence}
                onChange={(e) => setPaper("evidence", e.target.value)}
              />
            </Field>
            <Field id="coconut-comment" label="Comment">
              <textarea
                id="coconut-comment"
                className="coconut-input coconut-input--area"
                rows={2}
                value={fields.comment}
                onChange={(e) => setPaper("comment", e.target.value)}
              />
            </Field>
            <OrganismSuggestions
              id="coconut-org-suggest"
              note={offered?.note}
              suggestions={suggestions}
              chosen={(name) => hasOrganism(fields.organisms, name)}
              onPick={pickPaperOrganism}
            />
            {fields.organisms.map((o, i) => (
              <OrganismFields
                key={i}
                idBase={`coconut-org-${i}`}
                label={i === 0 ? "Organism" : `Organism ${i + 1}`}
                required={i === 0}
                value={o}
                onChange={(change) => setOrganism(i, change)}
                onRemove={
                  i > 0
                    ? () =>
                        setFields((f) => ({
                          ...f,
                          organisms: f.organisms.filter((_, j) => j !== i),
                        }))
                    : undefined
                }
              />
            ))}
            <div className="coconut-paper__add">
              <GlassButton
                tint="clear"
                size="sm"
                disabled={sending}
                onClick={() =>
                  setFields((f) => ({ ...f, organisms: [...f.organisms, EMPTY_ORGANISM] }))
                }
              >
                Add organism
              </GlassButton>
            </div>
          </fieldset>

          <div className="coconut-structures">
            <div className="coconut-structures__tools">
              <label className="coconut-pick-all">
                <input
                  ref={pickAll}
                  type="checkbox"
                  checked={allPicked}
                  disabled={sending || shown.length === 0}
                  onChange={(e) => {
                    setSaid("");
                    setPicked(
                      e.target.checked ? new Set(shown.map((s) => s.segmentId)) : new Set(),
                    );
                  }}
                />
                Select all
              </label>
              <GlassButton
                tint="clear"
                size="sm"
                disabled={sending || pickedShown.length === 0}
                onClick={removePicked}
              >
                {pickedShown.length > 0 ? `Remove selected (${pickedShown.length})` : "Remove selected"}
              </GlassButton>
              {checkable.length > 0 && (
                <GlassButton
                  tint="clear"
                  size="sm"
                  label="Check all in COCONUT"
                  disabled={sending || checking !== null}
                  onClick={() => void checkAll()}
                >
                  {checking !== null ? `Checking ${checking.at} of ${checking.of}…` : "Check all in COCONUT"}
                </GlassButton>
              )}
              {checkStopped && (
                <span className="coconut-check" role="status">
                  Check stopped: COCONUT did not answer. Try again later.
                </span>
              )}
            </div>
            <div className="coconut-structures__head" aria-hidden="true">
              <span className="mono-label">Structure</span>
              <span className="mono-label">Name</span>
            </div>
            <ol className="coconut-rows">
              {shown.map((s) => {
                const id = s.segmentId;
                const row = rowOf(id);
                const wasSent = sent.has(id);
                const isUnknown = !wasSent && unknown.has(id);
                const open = expanded.has(id);
                const tagId = `coconut-tag-${id}`;
                const moreId = `coconut-more-${id}`;
                const out = held(id) && !again.has(id);
                return (
                  <li
                    key={id}
                    aria-labelledby={tagId}
                    className={out ? "coconut-row coconut-row--out" : "coconut-row"}
                  >
                    <span className="coconut-row__tag">
                      <input
                        id={`coconut-pick-${id}`}
                        type="checkbox"
                        className="coconut-row__pick"
                        aria-label={`Select ${structureTag(s.n)}`}
                        checked={picked.has(id)}
                        disabled={sending}
                        onChange={(e) => {
                          setSaid("");
                          setPicked((x) => toggle(x, id, e.target.checked));
                        }}
                      />
                      <span id={tagId}>{structureTag(s.n)}</span>
                      {s.compound_id ? <span className="coconut-row__id">{s.compound_id}</span> : null}
                      {s.sameAs?.length ? (
                        <span className="coconut-row__same">{sameAsText(s.sameAs)}</span>
                      ) : null}
                      {s.natural === false ? <span className="coconut-row__same">Synthetic</span> : null}
                    </span>
                    <StructureCell structure={s} name={row.name} />
                    <div className="coconut-row__fields">
                      <input
                        className="coconut-input coconut-row__name"
                        aria-label={`Name for structure ${s.n}`}
                        aria-required={!out}
                        placeholder="Name"
                        value={row.name}
                        disabled={sending}
                        onChange={(e) => setRow(id, { name: e.target.value })}
                      />
                      {/* this structure's organism; empty: the paper's (curator test 2026-11-30) */}
                      <input
                        className="coconut-input coconut-row__organism"
                        aria-label={`Organism for structure ${s.n}`}
                        placeholder={fields.organisms[0]?.name ? `Organism: ${fields.organisms[0].name}` : "Organism (as the paper)"}
                        value={row.organism?.name ?? ""}
                        disabled={sending}
                        onChange={(e) => setRowOrganism(id, { name: e.target.value })}
                      />
                      <CoconutCheck inchikey={s.inchikey} tag={structureTag(s.n)} />
                    </div>
                    <span className="coconut-row__state">
                      {wasSent || isUnknown ? (
                        <>
                          {wasSent ? (
                            <span className="coconut-row__sent">Already sent</span>
                          ) : (
                            <span className="coconut-row__sent coconut-row__sent--unknown">
                              Unknown
                            </span>
                          )}
                          <label className="coconut-row__again">
                            <input
                              type="checkbox"
                              checked={again.has(id)}
                              disabled={sending}
                              onChange={(e) => sendAgain(id, e.target.checked)}
                            />
                            Send again
                          </label>
                        </>
                      ) : null}
                    </span>
                    <button
                      type="button"
                      className="coconut-row__more"
                      aria-expanded={open}
                      aria-controls={open ? moreId : undefined}
                      aria-describedby={tagId}
                      onClick={() => setExpanded((x) => toggle(x, id, !open))}
                    >
                      More
                    </button>
                    {open ? (
                      <fieldset id={moreId} className="coconut-row__detail" disabled={sending}>
                        <legend className="visually-hidden">Own values for {structureTag(s.n)}</legend>
                        <Field id={`${moreId}-comment`} label="Comment">
                          <textarea
                            id={`${moreId}-comment`}
                            className="coconut-input coconut-input--area"
                            rows={2}
                            placeholder={fields.comment || "As the paper"}
                            value={row.comment ?? ""}
                            onChange={(e) => setRow(id, { comment: e.target.value })}
                          />
                        </Field>
                        <Field id={`${moreId}-structural`} label="Structural comments">
                          <textarea
                            id={`${moreId}-structural`}
                            className="coconut-input coconut-input--area"
                            rows={2}
                            value={row.structuralComments}
                            onChange={(e) => setRow(id, { structuralComments: e.target.value })}
                          />
                        </Field>
                        <OrganismSuggestions
                          id={`${moreId}-org-suggest`}
                          note={offered?.note}
                          suggestions={suggestions}
                          chosen={(name) => sameName(row.organism?.name ?? "", name)}
                          onPick={(o) =>
                            setRow(id, {
                              organism: sameName(row.organism?.name ?? "", o.name)
                                ? EMPTY_ORGANISM
                                : o,
                            })
                          }
                        />
                        <OrganismFields
                          idBase={`${moreId}-org`}
                          label="Organism"
                          placeholder={fields.organisms[0]?.name || "As the paper"}
                          value={row.organism ?? EMPTY_ORGANISM}
                          onChange={(change) => setRowOrganism(id, change)}
                        />
                      </fieldset>
                    ) : null}
                  </li>
                );
              })}
            </ol>
            {gone.length > 0 ? (
              <section className="coconut-removed" aria-labelledby="coconut-removed-head">
                <div className="coconut-removed__head">
                  <h3 id="coconut-removed-head" className="mono-label coconut-removed__title">
                    {`Removed from this send (${gone.length})`}
                  </h3>
                  <GlassButton
                    ref={putBackAll}
                    tint="clear"
                    size="sm"
                    disabled={sending}
                    onClick={() => putBack(gone)}
                  >
                    Put back all
                  </GlassButton>
                </div>
                <ul className="coconut-removed__list">
                  {gone.map((s) => (
                    <li key={s.segmentId} className="coconut-removed__item">
                      <span className="coconut-row__tag">{structureTag(s.n)}</span>
                      <span className="coconut-removed__name">
                        {rowOf(s.segmentId).name.trim() || s.smiles}
                        {s.sameAs?.length ? (
                          <span className="coconut-row__same">{` ${sameAsText(s.sameAs)}`}</span>
                        ) : null}
                        {s.natural === false ? <span className="coconut-row__same"> Synthetic</span> : null}
                      </span>
                      <GlassButton
                        tint="clear"
                        size="sm"
                        label={`Put back ${structureTag(s.n)}`}
                        disabled={sending}
                        onClick={() => putBack([s])}
                      >
                        Put back
                      </GlassButton>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </div>
        </div>

        <footer className="coconut__foot glassbed">
          <div className="coconut__progress">
            <p id="coconut-status" className="coconut__status">
              {sending ? `Sent ${phase.done} of ${phase.total}` : (token && problem) || ""}
            </p>
            {sending ? (
              <ProgressBar
                value={phase.total > 0 ? phase.done / phase.total : 0}
                label="Sending to COCONUT"
                valueText={`Sent ${phase.done} of ${phase.total}`}
                size="sm"
              />
            ) : null}
          </div>
          <GlassButton
            tint="green"
            disabled={!canSend}
            describedBy="coconut-status"
            onClick={() => void send()}
          >
            {`Send ${toSend.length} to COCONUT`}
          </GlassButton>
        </footer>
      </form>
    );
  }

  return (
    <Modal
      box={dialog}
      className="coconut"
      labelledBy="coconut-title-head"
      onClose={close}
      busy={sending}
    >
      <header className="coconut__head">
        <h2 id="coconut-title-head" className="coconut__title">
          Send to COCONUT
        </h2>
        <div className="coconut__head-actions">
          {token !== null && phase.kind === "form" ? (
            <GlassButton tint="clear" size="sm" onClick={logOut}>
              Log out
            </GlassButton>
          ) : null}
          <GlassButton tint="clear" size="sm" disabled={sending} onClick={close}>
            Close
          </GlassButton>
        </div>
      </header>
      {leftOut.length > 0 && phase.kind !== "results" ? (
        <section className="coconut-held" aria-labelledby="coconut-held-head">
          <h3 id="coconut-held-head" className="mono-label coconut-held__head">
            {`Left out (${leftOut.length})`}
          </h3>
          <ul className="coconut-held__list">
            {leftOut.map((h) => (
              <li key={h.segmentId}>{heldReason(h)}</li>
            ))}
          </ul>
        </section>
      ) : null}
      {body}
      {/* Kept mounted (the results replace the form): the send's news, else what Remove or Put
          back did and the form's problem. */}
      <p className="visually-hidden" role="status" aria-live="polite">
        {news ??
          (phase.kind === "form" && token ? [said, problem].filter(Boolean).join(". ") : "")}
      </p>
    </Modal>
  );
}

type FieldProps = { id: string; label: string; required?: boolean | undefined; children: ReactNode };

/**
 * A labelled field. Required: a visible "Required" beside the label, kept out of the name
 * (the input carries aria-required, so a screen reader hears the state with the name).
 */
export function Field({ id, label, required, children }: FieldProps) {
  const name = (
    <label className="mono-label coconut-field__label" htmlFor={id}>
      {label}
    </label>
  );
  return (
    <div className="coconut-field">
      {required ? (
        <span className="coconut-field__head">
          {name}
          <span className="mono-label coconut-field__req" aria-hidden="true">
            · Required
          </span>
        </span>
      ) : (
        name
      )}
      {children}
    </div>
  );
}

type OrganismFieldsProps = {
  idBase: string;
  label: string;
  placeholder?: string;
  /** The paper's first organism: required unless every structure has its own. */
  required?: boolean | undefined;
  value: OrganismDraft;
  onChange: (change: Partial<OrganismDraft>) => void;
  onRemove?: (() => void) | undefined;
  /** Id of a note about the starting values (a model's suggestion). */
  describedBy?: string | undefined;
};

/**
 * The annotation's organisms as one-click suggestions above an organism field (owner,
 * 2026-11-30: the field starts empty). A pressed one is in the field; pressed again, it goes.
 */
export function OrganismSuggestions({
  id,
  note,
  suggestions,
  chosen,
  onPick,
}: {
  id: string;
  note: string | undefined;
  suggestions: OrganismDraft[];
  chosen: (name: string) => boolean;
  onPick: (organism: OrganismDraft) => void;
}) {
  if (suggestions.length === 0) return null;
  return (
    <div className="coconut-suggest" role="group" aria-labelledby={id}>
      <p id={id} className="mono-label coconut-suggest__note">
        {note ?? "Suggestions"}
      </p>
      <ul className="coconut-suggest__list">
        {suggestions.map((s) => (
          <li key={s.name}>
            <button
              type="button"
              className="coconut-suggest__item"
              aria-pressed={chosen(s.name)}
              onClick={() => onPick(s)}
            >
              <span className="coconut-suggest__name">{s.name}</span>
              {s.parts || s.location ? (
                <span className="coconut-suggest__more">
                  {[s.parts, s.location].filter(Boolean).join(" · ")}
                </span>
              ) : null}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** An organism: name, parts, one location and its ecosystems (lists are comma-separated). */
export function OrganismFields({
  idBase,
  label,
  placeholder,
  required,
  value,
  onChange,
  onRemove,
  describedBy,
}: OrganismFieldsProps) {
  return (
    <div className="coconut-organism">
      <div className="coconut-organism__name">
        <Field id={`${idBase}-name`} label={label} required={required}>
          <input
            id={`${idBase}-name`}
            className="coconut-input"
            aria-required={required || undefined}
            aria-describedby={describedBy}
            placeholder={placeholder}
            value={value.name}
            onChange={(e) => onChange({ name: e.target.value })}
          />
        </Field>
        {onRemove ? (
          <button type="button" className="coconut-organism__remove" onClick={onRemove}>
            Remove
          </button>
        ) : null}
      </div>
      <div className="coconut-organism__grid">
        <Field id={`${idBase}-parts`} label="Parts">
          <input
            id={`${idBase}-parts`}
            className="coconut-input"
            placeholder="Comma-separated"
            value={value.parts}
            onChange={(e) => onChange({ parts: e.target.value })}
          />
        </Field>
        <Field id={`${idBase}-location`} label="Location">
          <input
            id={`${idBase}-location`}
            className="coconut-input"
            value={value.location}
            onChange={(e) => onChange({ location: e.target.value })}
          />
        </Field>
        <Field id={`${idBase}-eco`} label="Ecosystems">
          <input
            id={`${idBase}-eco`}
            className="coconut-input"
            placeholder="Comma-separated"
            value={value.ecosystems}
            onChange={(e) => onChange({ ecosystems: e.target.value })}
          />
        </Field>
      </div>
    </div>
  );
}
