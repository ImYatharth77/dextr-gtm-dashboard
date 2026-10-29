// The dashboard's sections and who sees which. Admins see every section;
// everyone else sees the ones an admin ticked for them on Settings → Logins.
// The ids are what the database stores (profiles.sections) and its read
// rules check, so they stay put when a label changes.

export const SECTIONS = [
  // Home is the leadership overview: admins only, and where they land.
  { id: "company", label: "Home", home: "/", adminOnly: true },
  { id: "sales", label: "GTM", home: "/gtm", adminOnly: false },
  { id: "delivery", label: "Onboarding", home: "/onboarding", adminOnly: false },
  { id: "customers", label: "Customer Success", home: "/customers", adminOnly: false },
] as const;

export type Section = (typeof SECTIONS)[number]["id"];

/** The sections an admin can tick for someone on Settings → Logins. */
export const ASSIGNABLE = SECTIONS.filter((s) => !s.adminOnly);

/** Where someone with no sections lands. */
export const NO_ACCESS_PATH = "/no-access";

/** The sections this login sees, in nav order. */
export function sectionsFor(profile: { role: string; sections?: string[] | null }): Section[] {
  if (profile.role === "admin") return SECTIONS.map((s) => s.id);
  return ASSIGNABLE.filter((s) => profile.sections?.includes(s.id)).map((s) => s.id);
}

/** The first page for someone who sees these sections. */
export function landingPath(sections: Section[]): string {
  return SECTIONS.find((s) => sections.includes(s.id))?.home ?? NO_ACCESS_PATH;
}

/** Sections an admin can tick, from a form, deduped and in nav order. */
export function parseSections(values: unknown[]): Section[] {
  return ASSIGNABLE.filter((s) => values.includes(s.id)).map((s) => s.id);
}

/** "GTM and Onboarding", for tables and messages. */
export function sectionNames(sections: Section[]): string {
  const names = SECTIONS.filter((s) => sections.includes(s.id)).map((s) => s.label);
  if (names.length <= 1) return names[0] ?? "Nothing yet";
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}
