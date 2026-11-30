// The 2D drawing of a structure in the COCONUT forms: the same stored depiction its card shows,
// loaded through the shared depiction loader (owner gate, busy-server waits, the tab's cache).
// A click on a loaded drawing shows it larger in a dialog of its own, with its full SMILES.
import { useId, useRef, useState } from "react";
import { useDepiction } from "../api/depictions";
import { GlassButton } from "../ui/GlassButton";
import { Modal } from "../ui/modal";
import Structure from "../ui/Structure";
import { structureTag } from "../ui/tag";
import type { SubmitStructure } from "./types";

type Props = {
  /** The depiction URL (coconut/start drawingUrl); null: the structure has no drawing. */
  url: string | null;
  /** "[01]": names the drawing ("Structure [01]") and its larger view. */
  tag: string;
  className: string;
  /** Shown with the larger view: the structure's name and the SMILES that is sent. */
  name?: string | undefined;
  smiles?: string | undefined;
};

export default function CoconutDrawing({ url, tag, className, name, smiles }: Props) {
  const depiction = useDepiction(url);
  const [big, setBig] = useState(false);
  const drawing = (
    <Structure
      src={depiction.src}
      alt={`Structure ${tag}`}
      failed={url === null || depiction.failed}
      onRetry={depiction.retry ?? undefined}
    />
  );
  // only a loaded drawing can be shown larger
  if (depiction.src === null) return <div className={className}>{drawing}</div>;
  return (
    <>
      <button
        type="button"
        className={`${className} coconut-drawing__open`}
        aria-label={`Show ${tag} larger`}
        aria-haspopup="dialog"
        onClick={() => setBig(true)}
      >
        {drawing}
      </button>
      {big && (
        <DrawingLarge
          src={depiction.src}
          tag={tag}
          name={name}
          smiles={smiles}
          onClose={() => setBig(false)}
        />
      )}
    </>
  );
}

/** The larger view: the drawing as big as the window allows, its name and full SMILES. */
function DrawingLarge({
  src,
  tag,
  name,
  smiles,
  onClose,
}: {
  src: string;
  tag: string;
  name: string | undefined;
  smiles: string | undefined;
  onClose: () => void;
}) {
  const head = useId();
  const close = useRef<HTMLButtonElement>(null);
  const title = name?.trim() ? `${tag} ${name.trim()}` : tag;
  return (
    <Modal className="coconut-large" labelledBy={head} onClose={onClose} first={close} backdropClose>
      <header className="coconut-large__head">
        <h3 id={head} className="coconut-large__title">
          {title}
        </h3>
        <GlassButton ref={close} tint="clear" size="sm" onClick={onClose}>
          Close
        </GlassButton>
      </header>
      <div className="coconut-large__drawing">
        <Structure src={src} alt={`Structure ${tag}, larger`} />
      </div>
      {smiles ? <code className="coconut-large__smiles">{smiles}</code> : null}
    </Modal>
  );
}

/** A structure's row cell: its 2D drawing (click: larger) beside the paper's crop, and the SMILES that is sent under it. */
export function StructureCell({ structure, name }: { structure: SubmitStructure; name?: string }) {
  return (
    <div className="coconut-row__structure">
      <div className="coconut-row__pictures">
        <CoconutDrawing
          className="coconut-row__drawing"
          url={structure.drawing ?? null}
          tag={structureTag(structure.n)}
          name={name ?? structure.name}
          smiles={structure.smiles}
        />
        {structure.cropUrl ? (
          <img
            className="coconut-row__crop"
            src={structure.cropUrl}
            alt={`Crop ${structureTag(structure.n)}`}
            loading="lazy"
          />
        ) : null}
      </div>
      <code className="coconut-row__smiles">
        {structure.smiles}
      </code>
    </div>
  );
}
