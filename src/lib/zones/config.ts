// ACV zone names and where each starts. Rename a zone here; nothing else
// needs to change.

/** Zone 1 to Zone 4, in order. */
export const ZONE_LABELS = ["Beginner zone", "Rising zone", "Achiever zone", "Champion zone"] as const;

/** Attainment (quarterly won ACV / quarterly target) at which Zones 2, 3 and 4 start. */
export const ZONE_STARTS = [0.25, 0.5, 0.75] as const;
