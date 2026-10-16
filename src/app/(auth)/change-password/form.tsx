"use client";

import Link from "next/link";
import { useActionState } from "react";
import { MIN_PASSWORD_LENGTH } from "@/lib/password";
import { changePassword, logOut, type FormState } from "../actions";
import styles from "../auth.module.css";

export function ChangePasswordForm({ forced }: { forced: boolean }) {
  const [state, action, pending] = useActionState<FormState, FormData>(changePassword, {});
  return (
    <>
      <div>
        <h1>{forced ? "Choose your own password" : "Change your password"}</h1>
        <p className="muted">
          {forced
            ? "You logged in with a starting password from an admin. Choose your own before you continue."
            : "Enter your current password, then the new one twice."}
        </p>
      </div>
      <form action={action} className={styles.form} noValidate>
        <div className="field">
          <label htmlFor="current">{forced ? "Starting password" : "Current password"}</label>
          <input id="current" name="current" type="password" autoComplete="current-password" required className="input" />
        </div>
        <div className="field">
          <label htmlFor="password">New password</label>
          <input id="password" name="password" type="password" autoComplete="new-password" minLength={MIN_PASSWORD_LENGTH} required className="input" />
          <span className="muted small">At least {MIN_PASSWORD_LENGTH} characters.</span>
        </div>
        <div className="field">
          <label htmlFor="confirm">New password again</label>
          <input id="confirm" name="confirm" type="password" autoComplete="new-password" minLength={MIN_PASSWORD_LENGTH} required className="input" />
        </div>
        {state.error && (
          <p role="alert" className="error-text">
            {state.error}
          </p>
        )}
        <button type="submit" className="btn btn-primary" disabled={pending}>
          {pending ? "Saving…" : "Save new password"}
        </button>
        {!forced && (
          <div className={styles.footer}>
            <Link href="/settings">Back to Settings</Link>
          </div>
        )}
      </form>
      {forced && (
        // A separate form: the person may want to stop here and log out.
        <form action={logOut} className={styles.footer}>
          <span className="muted small">Not now?</span>
          <button type="submit" className="btn-link">
            Log out
          </button>
        </form>
      )}
    </>
  );
}
