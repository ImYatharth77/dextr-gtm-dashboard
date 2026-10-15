"use client";

import { useActionState, useEffect, useRef } from "react";
import { invitePerson, type InviteState } from "./actions";

export function InviteForm() {
  const [state, action, pending] = useActionState<InviteState, FormData>(invitePerson, {});
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (state.message) formRef.current?.reset();
  }, [state]);

  return (
    <form ref={formRef} action={action} noValidate style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "flex-end" }}>
      <div className="field" style={{ flex: "1 1 240px", maxWidth: 320 }}>
        <label htmlFor="invite-email">Email</label>
        <input id="invite-email" name="email" type="email" required className="input" placeholder="name@dextr.ai" />
      </div>
      <div className="field" style={{ flex: "1 1 200px", maxWidth: 280 }}>
        <label htmlFor="invite-name">Full name (optional)</label>
        <input id="invite-name" name="full_name" type="text" className="input" placeholder="Mubarak Khan" />
      </div>
      <button type="submit" className="btn btn-primary" disabled={pending}>
        {pending ? "Sending…" : "Send invite"}
      </button>
      <div style={{ flexBasis: "100%" }} aria-live="polite">
        {state.error && (
          <p role="alert" className="error-text">
            {state.error}
          </p>
        )}
        {state.message && <p className="notice notice-good">{state.message}</p>}
      </div>
    </form>
  );
}
