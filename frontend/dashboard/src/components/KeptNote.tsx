/** Says that typed work from before is still here, and lets the person go on with it or drop it. */
export default function KeptNote({ children, onContinue, onDrop, dropLabel = 'Throw it away' }: { children: string; onContinue?(): void; onDrop(): void; dropLabel?: string }) {
  return (
    <div className="banner" role="status">
      <span>{children}</span>
      <span className="actions">
        {onContinue ? (
          <button type="button" className="btn small primary" onClick={onContinue}>
            Continue
          </button>
        ) : null}
        <button type="button" className="btn small" onClick={onDrop}>
          {dropLabel}
        </button>
      </span>
    </div>
  );
}
