"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useActionState } from "react";
import { logIn, type FormState } from "../actions";
import styles from "../auth.module.css";

const LINK_ERRORS: Record<string, string> = {
  link: "That link has expired or was already used. Ask an admin for a new invite, or reset your password below.",
};

export function LoginForm() {
  const params = useSearchParams();
  const [state, action, pending] = useActionState<FormState, FormData>(logIn, {});
  const linkError = LINK_ERRORS[params.get("error") ?? ""];
  const error = state.error ?? linkError;

  return (
    <form action={action} className={styles.form} noValidate>
      <input type="hidden" name="next" value={params.get("next") ?? "/"} />
      <div className="field">
        <label htmlFor="email">Email</label>
        <input
          // React clears forms after each submit; keep the email after a failed attempt.
          key={state.email ?? ""}
          id="email"
          name="email"
          type="email"
          autoComplete="username"
          defaultValue={state.email}
          required
          className="input"
        />
      </div>
      <div className="field">
        <label htmlFor="password">Password</label>
        <input
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          className="input"
        />
      </div>
      {error && (
        <p role="alert" className="error-text">
          {error}
        </p>
      )}
      <button type="submit" className="btn btn-primary" disabled={pending}>
        {pending ? "Logging in…" : "Log in"}
      </button>
      <div className={styles.footer}>
        <Link href="/forgot-password">Forgot your password?</Link>
      </div>
    </form>
  );
}
