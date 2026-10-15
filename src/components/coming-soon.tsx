// Placeholder for screens that are built in later phases.
export function ComingSoon({ title, phase, children }: { title: string; phase: string; children: React.ReactNode }) {
  return (
    <section className="section">
      <h1>{title}</h1>
      <p className="notice">
        <strong>Not built yet.</strong> This screen arrives in {phase}.
      </p>
      <p className="muted" style={{ maxWidth: 760 }}>
        {children}
      </p>
    </section>
  );
}
