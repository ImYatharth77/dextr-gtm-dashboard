"use client";

import { useActionState } from "react";
import { MIN_PASSWORD_LENGTH } from "../constants";
import { setPassword, type FormState } from "../actions";
import styles from "../auth.module.css";

// Reached from an invite or password-reset email (after /auth/confirm has
// logged the person in), or by a logged-in user who wants a new password.
export function SetPasswordForm() {
  const [state, action, pending] = useActionState<FormState, FormData>(setPassword, {});

  return (
    <>
      <div>
        <h1>Set your password</h1>
        <p className="muted">At least {MIN_PASSWORD_LENGTH} characters.</p>
      </div>
      <form action={action} className={styles.form} noValidate>
        <div className="field">
          <label htmlFor="password">New password</label>
          <input
            id="password"
            name="password"
            type="password"
            autoComplete="new-password"
            minLength={MIN_PASSWORD_LENGTH}
            required
            className="input"
          />
        </div>
        <div className="field">
          <label htmlFor="confirm">Type it again</label>
          <input
            id="confirm"
            name="confirm"
            type="password"
            autoComplete="new-password"
            minLength={MIN_PASSWORD_LENGTH}
            required
            className="input"
          />
        </div>
        {state.error && (
          <p role="alert" className="error-text">
            {state.error}
          </p>
        )}
        <button type="submit" className="btn btn-primary" disabled={pending}>
          {pending ? "Saving…" : "Save password"}
        </button>
      </form>
    </>
  );
}
