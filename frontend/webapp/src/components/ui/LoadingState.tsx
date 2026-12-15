export function LoadingState({ label = 'Loading…' }: { label?: string }) {
  return (
    <div role="status" className="flex flex-col gap-2.5">
      <span className="sr-only">{label}</span>
      <div aria-hidden="true" className="h-[120px] rounded-[10px] bg-fill motion-safe:animate-pulse" />
      <div aria-hidden="true" className="h-3 w-3/5 rounded-md bg-fill" />
      <div aria-hidden="true" className="h-3 w-4/5 rounded-md bg-fill" />
    </div>
  );
}
