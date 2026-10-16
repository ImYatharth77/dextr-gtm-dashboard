import Link from "next/link";

export default function NotFound() {
  return (
    <main className="page">
      <section className="section" style={{ maxWidth: 640 }}>
        <h1>Page not found</h1>
        <p className="muted">That address isn&apos;t part of the Dextr GTM dashboard.</p>
        <p>
          <Link href="/">Go to Home</Link>
        </p>
      </section>
    </main>
  );
}
