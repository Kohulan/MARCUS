/*
 * Docs (Read mode, 2026-12-01). Direction contract (impeccable, seed key 97eabdfb):
 * THESIS: the manual is the questions a curator asks, in work order, each answered next to the
 *   real screen; it refuses the feature-tour of icon cards and the wall of reference prose.
 * OWN-WORLD: the Survey Sheet: paper ground, 1px line cells, forest-green headings, Geist Mono
 *   readouts; screenshots are plates on surface with "+" corner marks and a mono caption.
 * STORY: a first-time visitor finds their step in seconds; a curator scans the index, learns the
 *   keys, limits and COCONUT path, and opens the tool.
 * FIRST VIEWPORT: the title cell left (h1 "How to use MARCUS", lede, Open the tool) over the
 *   sticky question index; right, the first group and the upload answer with its plate.
 * FORM: questions first (candidate 5 of 6), seed key 97eabdfb.
 * FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review,
 *   the verdict, and DESIGN.md.
 *
 * Facts only from the tool's own code and screens. Screenshots: marcus.decimer.ai on 1 December
 * 2026 with Wu et al., Beilstein J. Org. Chem. 2022, 18, 200-207 (CC BY 4.0).
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import annotationImg from "../assets/docs/annotation.webp";
import batchImg from "../assets/docs/batch.webp";
import boxesImg from "../assets/docs/boxes.webp";
import cardCheckImg from "../assets/docs/card-check.webp";
import compareImg from "../assets/docs/compare.webp";
import editorImg from "../assets/docs/editor.webp";
import focusFormImg from "../assets/docs/focus-form.webp";
import focusImg from "../assets/docs/focus.webp";
import gridImg from "../assets/docs/grid.webp";
import homeImg from "../assets/docs/home.webp";
import paperImg from "../assets/docs/paper.webp";
import readDialogImg from "../assets/docs/read-dialog.webp";
import readingImg from "../assets/docs/reading.webp";
import rgroupsImg from "../assets/docs/rgroups.webp";
import { GlassLink } from "../ui/GlassButton";
import Kbd from "../ui/Kbd";
import StateBadge from "../ui/StateBadge";
import RgroupTag from "../workspace/RgroupTag";
import { REVIEW_KEYS } from "../workspace/useReviewKeys";
import { usePageTitle, pageMeta } from "./meta";
import "./info.css";
import "./docs.css";

const PAPER = "BJOC 18/23 · CC BY 4.0";

/** Every question on the page, in reading order, grouped as the work goes. */
export const DOC_GROUPS: { id: string; title: string; items: { id: string; q: string }[] }[] = [
  {
    id: "start",
    title: "Start",
    items: [
      { id: "upload", q: "What can I upload?" },
      { id: "read", q: "How do I read a paper?" },
      { id: "progress", q: "What happens while it reads?" },
    ],
  },
  {
    id: "review",
    title: "Review",
    items: [
      { id: "grid", q: "What am I looking at?" },
      { id: "focus", q: "How do I check structures quickly?" },
      { id: "compare", q: "The engines disagree. Which one is right?" },
      { id: "edit", q: "How do I fix a structure?" },
      { id: "boxes", q: "A box is wrong or missing. What now?" },
      { id: "undo", q: "I decided too fast. Can I undo it?" },
    ],
  },
  {
    id: "paper",
    title: "The paper",
    items: [
      { id: "text", q: "What did MARCUS find in the text?" },
      { id: "rgroups", q: "How do R-group tables work?" },
      { id: "natural", q: "How do I mark a natural product?" },
    ],
  },
  {
    id: "handover",
    title: "Hand over",
    items: [
      { id: "in-coconut", q: "Is it already in COCONUT?" },
      { id: "coconut", q: "How do I send structures to COCONUT?" },
      { id: "export", q: "How do I download the results?" },
    ],
  },
  {
    id: "more",
    title: "Good to know",
    items: [
      { id: "keys", q: "Which keys can I use?" },
      { id: "history", q: "Where are my papers later?" },
      { id: "data", q: "What happens to my data?" },
      { id: "local", q: "Can I run my own copy?" },
      { id: "short", q: "Short answers" },
    ],
  },
];

const QUESTION = new Map(DOC_GROUPS.flatMap((g) => g.items.map((i) => [i.id, i.q] as const)));

/** A screenshot on the sheet: a white plate in a hairline frame, a mono caption under it. */
function Plate({
  src,
  width,
  height,
  alt,
  caption,
  narrow,
}: {
  src: string;
  width: number;
  height: number;
  alt: string;
  caption: string;
  /** A small screen part (one card, one panel): shown at its own size, not stretched. */
  narrow?: boolean;
}) {
  return (
    <figure className={narrow ? "plate plate--narrow" : "plate"}>
      {/* the image opens full size on a click; keyboard users get the caption's link (a tall
          image as a Tab stop would sit partly under the footer bubbles, WCAG 2.4.11) */}
      <a className="plate__frame" href={src} target="_blank" rel="noopener noreferrer" tabIndex={-1}>
        {/* a small plate shows at its own size (the files are 2x): that size holds its space */}
        <img
          src={src}
          width={narrow ? Math.round(width / 2) : width}
          height={narrow ? Math.round(height / 2) : height}
          alt={alt}
          loading="lazy"
          decoding="async"
        />
      </a>
      <figcaption className="plate__caption">
        <span>{caption}</span>
        <span className="plate__source">
          {PAPER}
          {" · "}
          <a href={src} target="_blank" rel="noopener noreferrer">
            Full size<span className="visually-hidden">: {caption} (opens in a new tab)</span>
          </a>
        </span>
      </figcaption>
    </figure>
  );
}

/** `side`: the answer's one small plate stands beside the text (wide screens). */
function Q({ id, side, children }: { id: string; side?: boolean; children: ReactNode }) {
  return (
    <section id={id} className={side ? "docs-q docs-q--side" : "docs-q"} aria-labelledby={`${id}-h`}>
      <h3 id={`${id}-h`}>{QUESTION.get(id)}</h3>
      {children}
    </section>
  );
}

function Group({ id, children }: { id: string; children: ReactNode }) {
  const title = DOC_GROUPS.find((g) => g.id === id)?.title ?? id;
  return (
    <section className="docs-group" aria-labelledby={`g-${id}`}>
      <h2 id={`g-${id}`} className="docs-group__title">
        {title}
      </h2>
      {children}
    </section>
  );
}

/** A label as the tool prints it (control label, uppercase in CSS: "Read all pages"). */
const UI = ({ children }: { children: ReactNode }) => <span className="docs-ui">{children}</span>;

/** A machine string as the tool prints it, case kept ("natural_product", "[01]"). */
const Data = ({ children }: { children: ReactNode }) => (
  <span className="docs-ui docs-ui--data">{children}</span>
);

/** A ruled specimen table with its charcoal title bar. */
function Spec({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="docs-spec">
      <p className="docs-spec__head">{title}</p>
      {children}
    </div>
  );
}

/** The question the reader is at: the one the address names (#data) while it is on screen,
 * else the last one whose heading has passed the reading line. The line sits 96 px down the
 * window and slides to its bottom over the page's last screen, so the last questions (which
 * can never scroll up to 96 px) are reached too. */
function useCurrentQuestion(): string | null {
  const [current, setCurrent] = useState<string | null>(null);
  useEffect(() => {
    const sections = DOC_GROUPS.flatMap((g) => g.items)
      .map((i) => document.getElementById(i.id))
      .filter((el): el is HTMLElement => el !== null);
    if (sections.length === 0) return;
    let frame = 0;
    const pick = () => {
      frame = 0;
      const view = window.innerHeight;
      const left = document.documentElement.scrollHeight - view - window.scrollY;
      const line = 96 + (view - 96) * Math.max(0, 1 - left / view);
      const named = sections.find((s) => `#${s.id}` === window.location.hash);
      const top = named?.getBoundingClientRect().top;
      let next = sections[0]!.id;
      if (named && top !== undefined && top >= 0 && top < view - 48) {
        next = named.id;
      } else {
        for (const s of sections) {
          if (s.getBoundingClientRect().top > line) break;
          next = s.id;
        }
      }
      setCurrent((prev) => (prev === next ? prev : next));
    };
    const later = () => {
      if (!frame) frame = requestAnimationFrame(pick);
    };
    later();
    window.addEventListener("scroll", later, { passive: true });
    window.addEventListener("resize", later);
    window.addEventListener("hashchange", later);
    return () => {
      window.removeEventListener("scroll", later);
      window.removeEventListener("resize", later);
      window.removeEventListener("hashchange", later);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);
  return current;
}

const PHONE = "(max-width: 859.98px)";

/** Each group's questions fold: open on a wide screen, closed on a phone (after load, so the
 * pre-rendered page and the first client render agree). */
function useFolds(): [Record<string, boolean>, (id: string, open: boolean) => void] {
  const [open, setOpen] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(DOC_GROUPS.map((g) => [g.id, true])),
  );
  useEffect(() => {
    if (typeof window.matchMedia === "function" && window.matchMedia(PHONE).matches) {
      setOpen(Object.fromEntries(DOC_GROUPS.map((g) => [g.id, false])));
    }
  }, []);
  const set = (id: string, value: boolean) =>
    setOpen((prev) => (prev[id] === value ? prev : { ...prev, [id]: value }));
  return [open, set];
}

function Index({ current }: { current: string | null }) {
  const [open, setOpen] = useFolds();
  const nav = useRef<HTMLElement>(null);
  // the index may use the window from its top edge down to the footer bubbles (76 px): before
  // it sticks that is less than once stuck, so the first screen never runs under the footer
  useEffect(() => {
    const box = nav.current;
    if (!box) return;
    let frame = 0;
    let last = "";
    const fit = () => {
      frame = 0;
      const top = Math.max(20, box.getBoundingClientRect().top);
      const max = `${Math.max(240, window.innerHeight - top - 76)}px`;
      // once stuck the value holds: no style write (and recalc) on every scroll frame
      if (max !== last) box.style.setProperty("--docs-index-max", (last = max));
    };
    const later = () => {
      if (!frame) frame = requestAnimationFrame(fit);
    };
    fit();
    window.addEventListener("scroll", later, { passive: true });
    window.addEventListener("resize", later);
    return () => {
      window.removeEventListener("scroll", later);
      window.removeEventListener("resize", later);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);
  // keep the current question in view inside the index (it scrolls on its own; the page never moves)
  useEffect(() => {
    const box = nav.current;
    const link = box?.querySelector<HTMLElement>('a[aria-current="true"]');
    // a link in a folded group has no box: measuring it would throw the index to its top
    if (!box || !link || link.getClientRects().length === 0) return;
    if (box.scrollHeight <= box.clientHeight) return;
    const top = link.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
    if (top < box.scrollTop + 24 || top > box.scrollTop + box.clientHeight - 48) {
      box.scrollTop = Math.max(0, top - box.clientHeight / 3);
    }
  }, [current]);
  return (
    <nav ref={nav} className="docs-index" aria-label="Questions on this page">
      <p className="mono-label docs-index__head">On this page</p>
      <ol className="docs-index__groups">
        {DOC_GROUPS.map((g) => (
          <li key={g.id}>
            <details
              className="docs-index__fold"
              open={open[g.id]}
              onToggle={(e) => setOpen(g.id, e.currentTarget.open)}
            >
              <summary className="docs-index__group">{g.title}</summary>
              <ol className="docs-index__items">
              {g.items.map((i) => (
                <li key={i.id}>
                  <a href={`#${i.id}`} aria-current={current === i.id ? "true" : undefined}>
                    {i.q}
                  </a>
                </li>
              ))}
              </ol>
            </details>
          </li>
        ))}
      </ol>
    </nav>
  );
}

const LIMITS: [string, string][] = [
  ["Files", "PDF, or one structure image (PNG, JPEG, TIFF, WebP)"],
  ["Size", "Up to 20 MB"],
  ["Pages", "Up to 100 per PDF"],
  ["At once", "3 papers reading per browser; 10 uploads a minute"],
  ["Screen", "A desktop screen, at least 1024 px wide"],
  ["Kept", "30 days, then deleted with everything made from it"],
];

const ANNOTATION: [string, string, string][] = [
  ["organism", "Organism", "the species and its kingdom"],
  ["part", "Part", "the part of the organism, such as roots or stems"],
  ["place", "Place", "where it was collected"],
  ["name", "Name", "trivial names and abbreviations of compounds"],
  ["class", "Class", "compound classes and groups"],
  ["systematic", "Systematic", "IUPAC and IUPAC-like names"],
];

/** The badges and tags as the card draws them (StructureCard, grid.css, RgroupTag). */
const BADGES: [string, ReactNode, string][] = [
  ["agree3", <span key="agree3" className="state docs-agree">3 agree</span>, "All three engines read the same structure, stereo included."],
  ["agree2", <span key="agree2" className="state docs-agree">2 agree</span>, "Two of the three engines read the same structure."],
  ["stereo", <span key="stereo" className="state badge badge--amber">Stereo differs</span>, "Same atoms and bonds, different 3D arrangement: check the wedges."],
  ["differ", <span key="differ" className="state badge badge--amber">Differ</span>, "The engines read different structures: open Compare."],
  ["same", <span key="same" className="docs-same">Same as [03]</span>, "Another card holds the same structure: keep only one."],
  ["rgroups", <RgroupTag key="rgroups" labels={["R1", "R2"]} />, "A scaffold with open R-groups: it stands for several compounds."],
];

const EXPORTS: [string, string][] = [
  ["JSON", "Everything: each structure with its engine, state, names and R-group links, and the whole annotation of the paper."],
  ["CSV", "One row per structure: SMILES, state, page, number, compound ID and name, InChIKey, DOI, natural product, and organism, part, place and kingdom from the annotation."],
  ["SDF", "The structures as molfiles, with the same fields as properties, for chemistry software."],
];

const SHORT: [string, ReactNode][] = [
  [
    "A page says Failed. Why?",
    <>
      The page could not be read. The bar under the title names the page and the reason; press{" "}
      <UI>Retry page</UI> to read it again. MARCUS never shows a failed page as a page without
      structures.
    </>,
  ],
  [
    "Why does a card say Stereo differs?",
    <>
      The engines agree on the atoms and bonds but not on the 3D arrangement (wedges and
      hashes). Open <UI>Compare</UI> and check the stereo centres against the drawing.
    </>,
  ],
  [
    "My drawing is hand-drawn.",
    <>
      In <UI>Compare</UI>, switch <UI>Hand-drawn</UI> on under DECIMER: it reads the drawing
      again with the DECIMER model trained on hand-drawn structures.
    </>,
  ],
  [
    "Can I use it on a phone?",
    <>
      The tool needs a desktop screen (1024 px or wider). These pages work on a phone; the
      tool shows a short note there instead.
    </>,
  ],
  [
    "Does MARCUS send my paper to an AI company?",
    <>
      No. Every engine and the annotation model run on the group&apos;s own GPU server in
      Jena. See <Link to="/privacy">Privacy</Link>.
    </>,
  ],
  [
    "How do I cite MARCUS?",
    <>
      Use the citation on <Link to="/about#cite">About</Link> (Digital Discovery 2025,
      doi.org/10.1039/d5dd00313j).
    </>,
  ],
];

export default function Docs() {
  usePageTitle(pageMeta("/docs").title);
  const current = useCurrentQuestion();
  return (
    <main className="info docs">
      <div className="info__head docs__head">
        <div className="docs__title">
          <h1>How to use MARCUS</h1>
          <p className="info__lede">
            From a PDF to checked structures in COCONUT: every step, every button, every key.
          </p>
          <p className="mono-label info__updated">Updated 1 December 2026</p>
          <div className="docs__open glassbed">
            <GlassLink to="/app" tint="orange" size="sm">
              Open the tool
            </GlassLink>
          </div>
        </div>
        <Index current={current} />
      </div>

      <div className="info__body docs__body">
        <Group id="start">
          <Q id="upload">
            <p>
              A scientific PDF, or one image of a single structure. Drop it on the tool&apos;s page
              or press <UI>Choose a file</UI>. No account is needed. To see how it works first,
              press <UI>Try a sample paper</UI>: a synthetic article made for MARCUS.
            </p>
            <Spec title="Limits">
            <dl className="docs-table">
              {LIMITS.map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
            </Spec>
            <Plate
              src={homeImg}
              width={1660}
              height={796}
              alt="The tool's start page: a large drop zone that says Drop a PDF here, the engine menu set to DECIMER, the orange Choose a file button, and the list Your papers below."
              caption="The tool's start page"
            />
          </Q>

          <Q id="read">
            <p>MARCUS asks how to read it. You can switch later.</p>
            <ul>
              <li>
                <UI>Read all pages</UI> finds and reads every structure on every page. Use it for a
                whole paper.
              </li>
              <li>
                <UI>Pick a structure</UI> shows the pages first. Choose a page, then click a box:
                only that structure is read. It is faster when you need one compound.
              </li>
            </ul>
            <Plate
              src={readDialogImg}
              width={1520}
              height={872}
              alt="The dialog How should MARCUS read it? with two choices: Read all pages, every structure on every page; and Pick a structure, choose a page, then a box."
              caption="The choice after an upload"
            />
          </Q>

          <Q id="progress">
            <p>
              The steps run in order and show in the bar: <UI>Checking PDF</UI>,{" "}
              <UI>Reading pages</UI>, <UI>Reading structures</UI>, <UI>Reading the text</UI>, then{" "}
              <UI>Done</UI>. Cards appear one by one while the paper is still being read, so you
              can start checking at once.
            </p>
            <p>
              DECIMER Segmentation finds the drawings. Each one is read by three engines: DECIMER,
              MolParser and MolScribe. Docling extracts the text and the DOI, and the MARCUS model
              annotates the text and reads R-group tables. If the paper has a DOI, the header
              shows how many structures COCONUT already has for it.
            </p>
            <Plate
              src={readingImg}
              width={1660}
              height={518}
              alt="A paper being read: the step bar at Reading structures 0 of 13 at 40 percent, with the first structure cards already in the grid."
              caption="Reading: the cards arrive while the steps run"
            />
          </Q>
        </Group>

        <Group id="review">
          <Q id="grid">
            <p>
              The <UI>Review</UI> grid: one card per structure, numbered <Data>[01]</Data>,{" "}
              <Data>[02]</Data> in the order of the paper. Each card shows the drawing MARCUS read, the
              compound&apos;s number and name from the paper when it found them, the SMILES with{" "}
              <UI>Copy</UI>, the engine, and the actions.
            </p>
            <Spec title="States">
            <dl className="docs-states">
              <div>
                <dt>
                  <StateBadge state="to-check" />
                </dt>
                <dd>The engines differ: a person must look.</dd>
              </div>
              <div>
                <dt>
                  <StateBadge state="to-review" />
                </dt>
                <dd>Two or three engines read the same structure. Still check it.</dd>
              </div>
              <div>
                <dt>
                  <StateBadge state="accepted" />
                </dt>
                <dd>You accepted it. It can go to COCONUT and into the exports.</dd>
              </div>
              <div>
                <dt>
                  <StateBadge state="rejected" />
                </dt>
                <dd>You rejected it: not a structure, or not worth keeping.</dd>
              </div>
              <div>
                <dt>
                  <StateBadge state="failed" />
                </dt>
                <dd>It could not be read. The card says why.</dd>
              </div>
            </dl>
            </Spec>
            <Spec title="Badges and tags">
            <dl className="docs-states">
              {BADGES.map(([k, badge, v]) => (
                <div key={k}>
                  <dt>{badge}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
            </Spec>
            <p>
              The filters above the grid show one state at a time. <UI>Select all shown</UI> and
              the check boxes accept or reject many cards at once. <UI>More</UI> opens Copy
              molfile, Download molfile, Download image, Edit and a PubChem lookup.
            </p>
            <Plate
              src={gridImg}
              width={1660}
              height={554}
              alt="The review workspace: the paper's title, DOI and 0 already in COCONUT; the Review and Paper switch with the counts; the state filters with Review one by one; and the first row of structure cards, each with To check, the drawing, SMILES and Accept, Reject, Compare and More."
              caption="The review grid"
            />
          </Q>

          <Q id="focus">
            <p>
              Press <UI>Review one by one</UI>. Focus mode shows one structure large, the crop from
              the page beside it, every engine&apos;s reading below, and the page on the right. Decide
              with one key: <Kbd>A</Kbd> accept, <Kbd>R</Kbd> reject,{" "}
              <Kbd>E</Kbd> edit, <Kbd>C</Kbd> compare, <Kbd>←</Kbd> <Kbd>→</Kbd> previous and next,{" "}
              <Kbd>Esc</Kbd> back to the grid. <Kbd>?</Kbd> lists the keys.
            </p>
            <Plate
              src={focusImg}
              width={1660}
              height={1038}
              alt="Focus mode on structure [02]: the drawn structure and the crop from the page, the Accept A, Reject R, Edit E and Compare C buttons, the three engines' SMILES, and page 2 with every box marked on the right."
              caption="Focus mode: one structure, its crop and its page"
            />
            <p>
              Accept opens the COCONUT form beside the structure, already filled from the paper.
              Send it, or press <Kbd>Esc</Kbd> to move on and send later.
            </p>
            <Plate
              src={focusFormImg}
              width={1660}
              height={1038}
              alt="Focus mode after Accept: the structure carries the round Accepted stamp, and the COCONUT form for [02] is open beside it with Name, the model's organism suggestions, Organism, Parts, Location, Ecosystems and DOI."
              caption="Accept in focus mode opens the COCONUT form"
            />
          </Q>

          <Q id="compare">
            <p>
              Press <UI>Compare</UI> (or <Kbd>C</Kbd>). Every engine&apos;s drawing stands beside the
              crop from the paper, with its SMILES and whether it is valid. Engines that have not
              read the structure yet start when Compare opens.
            </p>
            <ul>
              <li>
                <UI>Marks</UI> colours the atoms where the engines read differently in orange.
                Switch to <UI>Common part</UI> to see what they share instead.
              </li>
              <li>
                <UI>Show on paper</UI> draws each answer over the crop, so you can see which one
                fits.
              </li>
              <li>
                <UI>Hand-drawn</UI> reads it again with DECIMER&apos;s hand-drawn model.{" "}
                <UI>Use coordinates</UI> lays MolScribe&apos;s answer out like the drawing.
              </li>
              <li>
                <UI>Use this one</UI> takes that engine&apos;s answer. <UI>Edit and use</UI> opens it
                in the editor first.
              </li>
            </ul>
            <Plate
              src={compareImg}
              width={1660}
              height={1142}
              alt="Compare engines for structure [01]: the paper's drawing, then DECIMER, MolParser and MolScribe with their drawings, the differing atoms marked in orange, their SMILES, Valid, and Use this one and Edit and use under each; the similarity table and the Marks and Differences or Common part switches at the bottom."
              caption="Compare engines, with the differences marked"
            />
          </Q>

          <Q id="edit">
            <p>
              <UI>Edit</UI> (or <Kbd>E</Kbd>) and <UI>Edit and use</UI> open Ketcher, laid out like
              the drawing in the paper, with the crop beside it. <UI>Find on paper</UI> shows the
              whole page with the structure boxed; zoom with + and −. You can also paste a SMILES.
              Saving the drawing accepts the structure and opens the COCONUT form.
            </p>
            <Plate
              src={editorImg}
              width={1660}
              height={1016}
              alt="The Edit structure dialog: the crop from the paper on the left with Find on paper, and the Ketcher editor on the right with the structure drawn in the paper's layout, the SMILES field, Use coordinates, and Cancel and Save drawing."
              caption="Edit structure: the crop beside Ketcher"
            />
          </Q>

          <Q id="boxes">
            <p>
              Open the <UI>Paper</UI> view. Above each page sits a small bar: zoom out, the zoom
              level, zoom in, <UI>Fit</UI>, and the box tools.
            </p>
            <ul>
              <li>
                <UI>Box</UI>: drag a new box around a structure MARCUS missed. It is read like the
                others and gets the next free number.
              </li>
              <li>
                <UI>Redraw</UI>: pick a box, then drag it again to fix where it starts and ends.
                The structure is read again.
              </li>
              <li>
                <UI>Delete box</UI> removes a box you drew yourself.
              </li>
            </ul>
            <p>
              <Kbd>Esc</Kbd> stops a drawing. A decided structure keeps its box: undo the decision
              first.
            </p>
            <Plate
              src={boxesImg}
              width={1040}
              height={1280}
              alt="Page 2 in the Paper view: Box and Redraw, the zoom bar with 100 percent and Fit, and the page with an orange box around each structure, numbered [01] to [10], two of them tagged with their R-groups."
              caption="A page with its boxes and the box tools"
              narrow
            />
          </Q>

          <Q id="undo">
            <p>
              Yes. A decided card shows <UI>Undo</UI>; in focus mode press <Kbd>U</Kbd>. The
              structure goes back to To check, as it was before.
            </p>
          </Q>
        </Group>

        <Group id="paper">
          <Q id="text">
            <p>
              Switch to <UI>Paper</UI>: the pages with their boxes, the paper&apos;s text, and the
              structures side by side. A click on a box or a card shows the same structure in all
              three. <UI>Download text</UI> saves the extracted text.
            </p>
            <p>
              The MARCUS model reads the text and marks what matters for COCONUT, in six colours.
              The panel above the text lists what it found; each mark shows where in the text it
              stands. <UI>Correct the annotation</UI> lets you fix a value.
            </p>
            <ul className="docs-ann">
              {ANNOTATION.map(([family, label, what]) => (
                <li key={family}>
                  <span className={`docs-ann__chip docs-ann__chip--${family}`}>{label}</span>
                  {what}
                </li>
              ))}
            </ul>
            <Plate
              src={paperImg}
              width={1660}
              height={934}
              alt="The Paper view: page 2 with the boxed structures on the left, the text with the model's suggestions and coloured marks in the middle, and the structure cards on the right."
              caption="The Paper view: pages, text and structures"
            />
            <Plate
              src={annotationImg}
              width={1060}
              height={1280}
              alt="The text column: the model suggestion panel lists the compound series and compound classes it found, and in the text the title's compound classes and Wikstroemia nutans carry their colour marks."
              caption="The annotation: what the model found, and where"
              narrow
            />
          </Q>

          <Q id="rgroups" side>
            <p>
              A scaffold drawn with R1, R2 stands for several compounds, listed in a table in the
              paper. MARCUS tags its card <UI>R-groups</UI> and the MARCUS model reads the table,
              using the page image and its text. The rows show under the card, marked{" "}
              <UI>Model output · check against the paper</UI>.
            </p>
            <ul>
              <li>
                <UI>Build structures</UI> makes one card per compound, each marked{" "}
                <Data>Built from [nn]</Data> and named from the table.
              </li>
              <li>
                <UI>Edit</UI> lets you correct a cell or add a row before you build; the table then
                says <UI>Edited</UI>.
              </li>
              <li>
                <UI>Run again</UI> asks the model to read the table once more.
              </li>
            </ul>
            <Plate
              src={rgroupsImg}
              width={712}
              height={550}
              alt="An R-group scaffold card: the table of compounds 10, 11 and 12 with R1 to R6 (H, OH, OMe, OGlc), and the buttons Build structures, Edit and Run again above Accept, Reject, Compare and More."
              caption="An R-group table under its scaffold"
              narrow
            />
          </Q>

          <Q id="natural" side>
            <p>
              Each card has <UI>Natural</UI> and <UI>Synthetic</UI>. The mark is yours: MARCUS does
              not guess it. A structure marked synthetic starts outside the COCONUT send, and the
              exports carry the mark in a <Data>natural_product</Data> column.
            </p>
            <Plate
              src={cardCheckImg}
              width={712}
              height={790}
              alt="An accepted card for compound 1, wikstronutin: the Accepted stamp, Natural pressed beside Synthetic, the answer Not in COCONUT, and Undo."
              caption="A card marked Natural and checked in COCONUT"
              narrow
            />
          </Q>
        </Group>

        <Group id="handover">
          <Q id="in-coconut">
            <p>
              Press <UI>In COCONUT?</UI> on a card. MARCUS asks COCONUT for the structure&apos;s
              InChIKey and answers <UI>In COCONUT</UI> (the same molecule, with its COCONUT ID),{" "}
              <UI>Same skeleton</UI> (the same atoms and bonds, other stereo) or{" "}
              <UI>Not in COCONUT</UI>. The send form has <UI>Check all in COCONUT</UI> for every
              row. COCONUT allows a few searches a minute, so a long list takes a little while.
            </p>
          </Q>

          <Q id="coconut">
            <p>Two ways, both with your own COCONUT account:</p>
            <ul>
              <li>
                <b>One structure:</b> Accept opens the form beside it. The title, DOI, name and the
                model&apos;s organism suggestions are filled in from the paper; click a suggestion to
                use it.
              </li>
              <li>
                <b>Many at once:</b> <UI>Send N to COCONUT</UI> in the header lists every accepted
                structure with its number, compound ID, crop, name and organism. Synthetic
                structures and repeats start under <UI>Removed from this send</UI>; put any of them
                back.
              </li>
            </ul>
            <p>
              You log in to COCONUT at the end. Your login passes through the MARCUS server to
              COCONUT and is never stored. Sent structures say <UI>Already sent</UI>.
            </p>
            <Plate
              src={batchImg}
              width={1660}
              height={1140}
              alt="The Send to COCONUT form: the paper's title, DOI, evidence and comment, the model's organism suggestions on the left; on the right one row per accepted structure with its drawing, crop, name, organism and In COCONUT?, Check all in COCONUT at the top, and Send 2 to COCONUT at the bottom."
              caption="Sending many structures at once"
            />
          </Q>

          <Q id="export">
            <p>
              Press <UI>Export</UI> in the header and pick a format, for the accepted structures
              only or for all of them.
            </p>
            <Spec title="Export formats">
            <dl className="docs-table">
              {EXPORTS.map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
            </Spec>
          </Q>
        </Group>

        <Group id="more">
          <Q id="keys">
            <p>In focus mode, while the structure has focus:</p>
            <Spec title="Focus mode keys">
            <dl className="docs-keys">
              {REVIEW_KEYS.map(({ shown, label }) => (
                <div key={label}>
                  <dt>
                    <Kbd>{shown}</Kbd>
                  </dt>
                  <dd>{label}</dd>
                </div>
              ))}
            </dl>
            </Spec>
            <p>
              The keys do nothing while you type in a field, in the editor, or with Ctrl, Alt or
              Cmd held.
            </p>
          </Q>

          <Q id="history">
            <p>
              On the tool&apos;s start page under <UI>Your papers</UI>, and on the home page under{" "}
              <UI>Browse your history</UI>. Your browser holds a secret key in a cookie that ties
              the papers to it: another browser cannot open them. Upload the same PDF again and
              MARCUS opens your earlier paper. Delete a paper whenever you like; after 30 days it
              is deleted anyway.
            </p>
          </Q>

          <Q id="data">
            <p>
              Your files stay on the servers of Friedrich Schiller University Jena and are deleted
              after 30 days. No paper goes to an outside AI service. MARCUS counts visits with
              Matomo, never which paper you opened. The details are on{" "}
              <Link to="/privacy">Privacy</Link>.
            </p>
          </Q>

          <Q id="local">
            <p>
              Yes, with Docker. The try-out runs the whole app with fake engines and no GPU; the
              full version needs an NVIDIA GPU with about 20 GB of memory and the MARCUS model from
              Zenodo.
            </p>
            {/* scrolls sideways on a phone: focusable so the keyboard can scroll it */}
            <pre className="docs-code" tabIndex={0} aria-label="Commands to run the try-out version">
              <code>
                {"git clone https://github.com/Kohulan/MARCUS.git\n" +
                  "cd MARCUS/backend && cp .env.example .env   # set the two passwords\n" +
                  "docker compose -p marcus-v2 -f docker-compose.yml -f docker-compose.fake.yml up -d --build\n" +
                  "# then open http://localhost:18090/"}
              </code>
            </pre>
            <p>
              The full steps, the GPU version and updates are in the{" "}
              <a href="https://github.com/Kohulan/MARCUS#run-marcus-locally-with-docker">
                README on GitHub
              </a>
              .
            </p>
          </Q>

          <Q id="short">
            <dl className="docs-short">
              {SHORT.map(([q, a]) => (
                <div key={q}>
                  <dt>{q}</dt>
                  <dd>{a}</dd>
                </div>
              ))}
            </dl>
          </Q>
        </Group>
      </div>
    </main>
  );
}
