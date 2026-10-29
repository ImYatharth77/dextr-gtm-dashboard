// The dashboard's sections and who sees which. Admins see every section;
// everyone else sees the ones an admin ticked for them on Settings → Logins.

// Company comes first: leadership lands on it.
export const SECTIONS = [
  { id: "company", label: "Company", home: "/company" },
  { id: "sales", label: "Sales", home: "/" },
  { id: "delivery", label: "Delivery", home: "/delivery" },
  { id: "customers", label: "Customers", home: "/customers" },
] as const;

export type Section = (typeof SECTIONS)[number]["id"];

/** Where someone with no sections lands. */
export const NO_ACCESS_PATH = "/no-access";

/** The sections this login sees, in nav order. */
export function sectionsFor(profile: { role: string; sections?: string[] | null }): Section[] {
  if (profile.role === "admin") return SECTIONS.map((s) => s.id);
  return SECTIONS.filter((s) => profile.sections?.includes(s.id)).map((s) => s.id);
}

/** The first page for someone who sees these sections. */
export function landingPath(sections: Section[]): string {
  return SECTIONS.find((s) => sections.includes(s.id))?.home ?? NO_ACCESS_PATH;
}

/** Known sections from a form, deduped and in nav order. */
export function parseSections(values: unknown[]): Section[] {
  return SECTIONS.filter((s) => values.includes(s.id)).map((s) => s.id);
}

/** "Sales and Delivery", for tables and messages. */
export function sectionNames(sections: Section[]): string {
  const names = SECTIONS.filter((s) => sections.includes(s.id)).map((s) => s.label);
  if (names.length <= 1) return names[0] ?? "Nothing yet";
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}
