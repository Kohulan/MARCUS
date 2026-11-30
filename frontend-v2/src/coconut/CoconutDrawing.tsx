// The 2D drawing of a structure in the COCONUT forms: the same stored depiction its card shows,
// loaded through the shared depiction loader (owner gate, busy-server waits, the tab's cache).
import { useDepiction } from "../api/depictions";
import Structure from "../ui/Structure";
import { structureTag } from "../ui/tag";
import type { SubmitStructure } from "./types";

type Props = {
  /** The depiction URL (coconut/start drawingUrl); null: the structure has no drawing. */
  url: string | null;
  alt: string;
  className: string;
};

export default function CoconutDrawing({ url, alt, className }: Props) {
  const depiction = useDepiction(url);
  return (
    <div className={className}>
      <Structure
        src={depiction.src}
        alt={alt}
        failed={url === null || depiction.failed}
        onRetry={depiction.retry ?? undefined}
      />
    </div>
  );
}

/** A structure's row cell: its 2D drawing, and the SMILES that is sent under it. */
export function StructureCell({ structure }: { structure: SubmitStructure }) {
  return (
    <div className="coconut-row__structure">
      <CoconutDrawing
        className="coconut-row__drawing"
        url={structure.drawing ?? null}
        alt={`Structure ${structureTag(structure.n)}`}
      />
      <code className="coconut-row__smiles" title={structure.smiles}>
        {structure.smiles}
      </code>
    </div>
  );
}
