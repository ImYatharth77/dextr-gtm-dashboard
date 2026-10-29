"use client";

import { useActionState, useState } from "react";
import { ASSIGNABLE, type Section } from "@/lib/access";
import { MIN_PASSWORD_LENGTH, generatePassword } from "@/lib/password";
import { addPerson, deleteLogin, resetPassword, setRole, setSections, type InviteState } from "./actions";

function PasswordField({ id, label }: { id: string; label: string }) {
  const [value, setValue] = useState("");
  const [shown, setShown] = useState(false);
  return (
    <div className="field" style={{ flex: "1 1 380px", maxWidth: 480 }}>
      <label htmlFor={id}>{label}</label>
      <div style={{ display: "flex", gap: 6 }}>
        <input
          id={id}
          name="password"
          type={shown ? "text" : "password"}
          autoComplete="new-password"
          minLength={MIN_PASSWORD_LENGTH}
          required
          className="input"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          style={{ fontFamily: shown ? "ui-monospace, Menlo, monospace" : undefined, minWidth: 210 }}
        />
        <button
          type="button"
          className="btn"
          onClick={() => {
            setValue(generatePassword());
            setShown(true);
          }}
        >
          Generate
        </button>
        <button type="button" className="btn" aria-pressed={shown} onClick={() => setShown(!shown)}>
          {shown ? "Hide" : "Show"}
        </button>
      </div>
      <span className="muted small">At least {MIN_PASSWORD_LENGTH} characters. Copy it before saving; it isn&apos;t shown again.</span>
    </div>
  );
}

function Result({ state }: { state: InviteState }) {
  return (
    <div style={{ flexBasis: "100%" }} aria-live="polite">
      {state.error && (
        <p role="alert" className="error-text">
          {state.error}
        </p>
      )}
      {state.message && <p className="notice notice-good">{state.message}</p>}
    </div>
  );
}

/** One checkbox per section, named "sections". */
function SectionBoxes({ idPrefix, checked }: { idPrefix: string; checked: Section[] }) {
  return (
    <span style={{ display: "flex", flexWrap: "wrap", gap: "4px 14px" }}>
      {ASSIGNABLE.map((s) => (
        <label key={s.id} htmlFor={`${idPrefix}-${s.id}`} style={{ display: "inline-flex", alignItems: "center", gap: 6, minHeight: 32 }}>
          <input id={`${idPrefix}-${s.id}`} type="checkbox" name="sections" value={s.id} defaultChecked={checked.includes(s.id)} />
          {s.label}
        </label>
      ))}
    </span>
  );
}

export function AddPersonForm() {
  const [state, action, pending] = useActionState<InviteState, FormData>(addPerson, {});
  const [admin, setAdmin] = useState(false);

  return (
    // A new key after each success clears the form, including the password.
    <form key={state.message ?? "add-person"} action={action} noValidate style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "flex-start" }}>
      <div className="field" style={{ flex: "1 1 220px", maxWidth: 300 }}>
        <label htmlFor="new-email">Email</label>
        <input id="new-email" name="email" type="email" required className="input" placeholder="name@dextr.ai" autoComplete="off" />
      </div>
      <div className="field" style={{ flex: "1 1 200px", maxWidth: 260 }}>
        <label htmlFor="new-name">Full name</label>
        <input id="new-name" name="full_name" type="text" className="input" placeholder="Mubarak Khan" autoComplete="off" />
      </div>
      <PasswordField id="new-password" label="Starting password" />
      <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
        <legend style={{ fontSize: 13, marginBottom: 4 }}>Sees</legend>
        <span style={{ display: "flex", flexWrap: "wrap", gap: "4px 14px" }}>
          <label htmlFor="new-admin" style={{ display: "inline-flex", alignItems: "center", gap: 6, minHeight: 32 }}>
            <input id="new-admin" type="checkbox" name="admin" value="1" checked={admin} onChange={(e) => setAdmin(e.target.checked)} />
            Everything (admin)
          </label>
          {!admin && <SectionBoxes idPrefix="new-sections" checked={["sales"]} />}
        </span>
      </fieldset>
      <div className="field">
        <span aria-hidden="true" style={{ fontSize: 13 }}>
          &nbsp;
        </span>
        <button type="submit" className="btn btn-primary" disabled={pending}>
          {pending ? "Adding…" : "Add person"}
        </button>
      </div>
      <Result state={state} />
    </form>
  );
}

export function ResetPasswordButton({ userId, email }: { userId: string; email: string }) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState<InviteState, FormData>(async (prev, formData) => {
    const result = await resetPassword(prev, formData);
    if (result.message) setOpen(false); // close the form once the password is set
    return result;
  }, {});

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      {!open && (
        <button type="button" className="btn-link" style={{ minHeight: 32, padding: 0, textAlign: "left" }} onClick={() => setOpen(true)}>
          Reset password
        </button>
      )}
      {open && (
        <form action={action} noValidate style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "flex-end" }}>
          <input type="hidden" name="user_id" value={userId} />
          <PasswordField id={`reset-${userId}`} label={`New starting password for ${email}`} />
          <button type="submit" className="btn btn-primary" disabled={pending}>
            {pending ? "Saving…" : "Set password"}
          </button>
          <button type="button" className="btn" onClick={() => setOpen(false)}>
            Cancel
          </button>
        </form>
      )}
      <Result state={state} />
    </div>
  );
}

/** An admin's button to delete someone else's login, after a confirm. */
export function DeleteLoginButton({ userId, email }: { userId: string; email: string }) {
  const [state, action, pending] = useActionState<InviteState, FormData>(deleteLogin, {});
  return (
    <form
      action={action}
      noValidate
      aria-label={`Delete ${email}`}
      style={{ display: "flex", flexDirection: "column", gap: 4 }}
      onSubmit={(e) => {
        if (!window.confirm(`Delete ${email}'s login? They're logged out straight away and can't log in again. This can't be undone; you'd have to add them again.`)) e.preventDefault();
      }}
    >
      <input type="hidden" name="user_id" value={userId} />
      <button type="submit" className="btn-link" style={{ minHeight: 32, padding: 0, textAlign: "left", color: "var(--bad)" }} disabled={pending}>
        {pending ? "Deleting…" : "Delete login"}
      </button>
      <Result state={state} />
    </form>
  );
}

/** An admin's checkboxes for what one member sees, saved on its own. */
export function SectionsForm({ userId, email, sections }: { userId: string; email: string; sections: Section[] }) {
  const [state, action, pending] = useActionState<InviteState, FormData>(setSections, {});
  return (
    <form action={action} noValidate aria-label={`What ${email} sees`} style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
      <input type="hidden" name="user_id" value={userId} />
      <SectionBoxes idPrefix={`sections-${userId}`} checked={sections} />
      <button type="submit" className="btn" disabled={pending}>
        {pending ? "Saving…" : "Save"}
      </button>
      <Result state={state} />
    </form>
  );
}

/** An admin's switch between admin and member for someone else. */
export function RoleForm({ userId, email, role }: { userId: string; email: string; role: "admin" | "member" }) {
  const [state, action, pending] = useActionState<InviteState, FormData>(setRole, {});
  const next = role === "admin" ? "member" : "admin";
  return (
    <form
      action={action}
      noValidate
      aria-label={`Access for ${email}`}
      style={{ display: "flex", flexDirection: "column", gap: 4 }}
      onSubmit={(e) => {
        if (!window.confirm(next === "admin" ? `Make ${email} an admin? They'll see everything and can change Settings and logins.` : `Make ${email} a member? They'll see only what's ticked for them.`)) e.preventDefault();
      }}
    >
      <input type="hidden" name="user_id" value={userId} />
      <input type="hidden" name="role" value={next} />
      <span>{role === "admin" ? "Admin" : "Member"}</span>
      <button type="submit" className="btn-link" style={{ minHeight: 28, padding: 0, textAlign: "left" }} disabled={pending}>
        {pending ? "Saving…" : next === "admin" ? "Make admin" : "Make member"}
      </button>
      <Result state={state} />
    </form>
  );
}
