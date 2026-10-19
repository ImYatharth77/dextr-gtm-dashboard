"use client";

import { useSearchParams } from "next/navigation";
import { useActionState } from "react";
import { logIn, type FormState } from "../actions";
import styles from "../auth.module.css";

export function LoginForm() {
  const params = useSearchParams();
  const [state, action, pending] = useActionState<FormState, FormData>(logIn, {});
  const error = state.error;

  return (
    <form action={action} className={styles.form} noValidate>
      {params.get("removed") && !error && (
        <p role="status" className="notice">
          You&apos;ve been logged out because your login no longer has access. Ask one of the dashboard&apos;s admins if
          that&apos;s a mistake.
        </p>
      )}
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
      <p className="muted small">Forgot your password? Ask one of the dashboard&apos;s admins to reset it.</p>
    </form>
  );
}
