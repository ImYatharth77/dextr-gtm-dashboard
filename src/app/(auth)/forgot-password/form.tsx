"use client";

import Link from "next/link";
import { useActionState } from "react";
import { requestPasswordReset, type FormState } from "../actions";
import styles from "../auth.module.css";

export function ForgotPasswordForm() {
  const [state, action, pending] = useActionState<FormState, FormData>(requestPasswordReset, {});

  return (
    <>
      <div>
        <h1>Reset your password</h1>
        <p className="muted">We&apos;ll email you a link to set a new one.</p>
      </div>
      {state.message ? (
        <p role="status" className="notice notice-good">
          {state.message}
        </p>
      ) : (
        <form action={action} className={styles.form} noValidate>
          <div className="field">
            <label htmlFor="email">Email</label>
            <input id="email" name="email" type="email" autoComplete="username" required className="input" />
          </div>
          {state.error && (
            <p role="alert" className="error-text">
              {state.error}
            </p>
          )}
          <button type="submit" className="btn btn-primary" disabled={pending}>
            {pending ? "Sending…" : "Email me a link"}
          </button>
        </form>
      )}
      <div className={styles.footer}>
        <Link href="/login">Back to log in</Link>
      </div>
    </>
  );
}
