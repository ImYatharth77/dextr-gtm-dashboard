import type { Metadata } from "next";
import { Suspense } from "react";
import { mustChangePassword } from "@/lib/auth";
import { ChangePasswordForm } from "./form";

export const metadata: Metadata = { title: "Change password" };

async function Form() {
  return <ChangePasswordForm forced={await mustChangePassword()} />;
}

export default function ChangePasswordPage() {
  return (
    <Suspense fallback={<p className="muted">Loading…</p>}>
      <Form />
    </Suspense>
  );
}
