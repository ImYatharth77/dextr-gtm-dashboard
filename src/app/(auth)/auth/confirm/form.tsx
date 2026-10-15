"use client";

import { useSearchParams } from "next/navigation";
import { useActionState } from "react";
import { confirmEmailLink, type FormState } from "../../actions";
import styles from "../../auth.module.css";

export function ConfirmForm() {
  const params = useSearchParams();
  const [state, action, pending] = useActionState<FormState, FormData>(confirmEmailLink, {});
  const isInvite = params.get("type") === "invite";

  return (
    <>
      <div>
        <h1>{isInvite ? "Welcome to Dextr GTM" : "Reset your password"}</h1>
        <p className="muted">Click continue to set your password.</p>
      </div>
      <form action={action} className={styles.form}>
        <input type="hidden" name="token_hash" value={params.get("token_hash") ?? ""} />
        <input type="hidden" name="type" value={params.get("type") ?? ""} />
        <input type="hidden" name="next" value={params.get("next") ?? "/set-password"} />
        {state.error && (
          <p role="alert" className="error-text">
            {state.error}
          </p>
        )}
        <button type="submit" className="btn btn-primary" disabled={pending}>
          {pending ? "Checking link…" : "Continue"}
        </button>
      </form>
    </>
  );
}
