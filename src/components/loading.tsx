// A card of shimmering lines shown while a section loads. Screen readers hear
// the label instead.
export function Loading({ label, lines = 4 }: { label: string; lines?: number }) {
  const widths = ["38%", "92%", "84%", "70%", "88%", "60%"];
  return (
    <section className="section card skeleton" role="status" aria-live="polite">
      <span className="sr-only">{label}…</span>
      <div className="skeleton-line" style={{ width: widths[0], height: 20 }} aria-hidden="true" />
      {Array.from({ length: lines }, (_, i) => (
        <div key={i} className="skeleton-line" style={{ width: widths[(i % (widths.length - 1)) + 1] }} aria-hidden="true" />
      ))}
    </section>
  );
}
