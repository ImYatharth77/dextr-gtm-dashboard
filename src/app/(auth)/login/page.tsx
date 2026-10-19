import type { Metadata } from "next";
import { Suspense } from "react";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Log in" };

export default function LoginPage() {
  return (
    <>
      <div>
        <h1>Log in</h1>
        <p className="muted">Accounts are created by the dashboard&apos;s admins. Ask one if you need one.</p>
      </div>
      <Suspense>
        <LoginForm />
      </Suspense>
    </>
  );
}
