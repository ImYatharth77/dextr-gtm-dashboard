import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { landingPath, NO_ACCESS_PATH } from "@/lib/access";
import { mySections } from "@/lib/auth";

export const metadata: Metadata = { title: "No access yet" };

// Where someone lands when an admin hasn't given them any section yet.
async function Content() {
  await connection();
  const home = landingPath(await mySections());
  if (home !== NO_ACCESS_PATH) redirect(home);
  return (
    <section className="section" style={{ maxWidth: 640 }}>
      <h1>No access yet</h1>
      <p className="muted">Your login works, but you haven&apos;t been given any part of the dashboard yet. Ask an admin to tick what you should see on Settings, under Logins.</p>
      <p>
        <Link href="/change-password">Change your password</Link>
      </p>
    </section>
  );
}

export default function NoAccessPage() {
  return (
    <Suspense fallback={null}>
      <Content />
    </Suspense>
  );
}
