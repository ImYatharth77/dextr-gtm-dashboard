import Link from "next/link";

// Inside the dashboard the top bar and page frame are already there.
export default function DashboardNotFound() {
  return (
    <section className="section" style={{ maxWidth: 640 }}>
      <h1>Page not found</h1>
      <p className="muted">That address isn&apos;t part of the Dextr GTM dashboard.</p>
      <p>
        <Link href="/">Go to Home</Link>
      </p>
    </section>
  );
}
