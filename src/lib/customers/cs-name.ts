// The suggested name for a new CS deal. On its own, with no server imports,
// so the Customer Success screen can use it in the browser.

/** "Harbor Inn – Customer Success" from "Harbor Inn – Onboarding" (or any name). */
export function suggestedCsName(onboardingName: string): string {
  const base = onboardingName.trim().replace(/\s*[–—-]\s*onboarding\s*$/i, "");
  return `${base || onboardingName.trim()} – Customer Success`;
}
