import { GlassButton } from "../ui/GlassButton";
import "./grid.css";

type BulkBarProps = {
  count: number;
  /** Selected cards with a structure to accept (of those still to decide, if any). */
  acceptCount: number;
  /** Selected cards a Reject would decide (those still to decide, if any). */
  rejectCount: number;
  /** Selected cards already decided, left as they are. */
  kept: number;
  /** Selected cards that are "Not read yet", and the engine that would read them. */
  notRead: number;
  engineLabel: string;
  busy: boolean;
  onAccept: () => void;
  onReject: () => void;
  onRead: () => void;
  onClear: () => void;
};

/** The actions on the selected cards; it sits at the bottom of the window while you scroll. */
export default function BulkBar({
  count,
  acceptCount,
  rejectCount,
  kept,
  notRead,
  engineLabel,
  busy,
  onAccept,
  onReject,
  onRead,
  onClear,
}: BulkBarProps) {
  return (
    <div className="rg-bulk glassbed" role="group" aria-label={`${count} selected`}>
      <GlassButton tint="green" disabled={busy || acceptCount === 0} onClick={onAccept}>
        {`Accept ${acceptCount}`}
      </GlassButton>
      <GlassButton tint="clear" disabled={busy} onClick={onReject}>
        {`Reject ${rejectCount}`}
      </GlassButton>
      {notRead > 0 && (
        <GlassButton tint="clear" disabled={busy} onClick={onRead}>
          {`Read ${notRead} with ${engineLabel}`}
        </GlassButton>
      )}
      <GlassButton tint="clear" onClick={onClear}>
        Clear
      </GlassButton>
      {kept > 0 && <p className="rg-bulk__kept">{`${kept} already decided: left as they are`}</p>}
    </div>
  );
}
