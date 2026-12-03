// Customer Success is split into two segments by the CS deal's "Deal segment"
// in HubSpot (deal_segment: "SMB" or "Enterprise"). This file is the one place
// that decides which segment a deal is in; the loader filters with it and the
// screen shows the switch from SEGMENTS.
//
// A deal with no segment, or a value we don't know, is in neither segment. It
// is never guessed or defaulted; the screen counts them instead.

export type SegmentId = "smb" | "enterprise";

/**
 * Rules one segment can have of its own. Empty for now: every segment uses the
 * same health, asks, checklist and ticket rules. Add a field here, set it per
 * segment in SEGMENTS, and read it where the rule applies.
 */
export type SegmentRules = Record<string, never>;

export type Segment = {
  id: SegmentId;
  label: string;
  /** The value of HubSpot's deal_segment for this segment. */
  hubspotValue: string;
  rules: SegmentRules;
};

/** The segments, in the order the switch shows them. The first is the default. */
export const SEGMENTS: readonly Segment[] = [
  { id: "smb", label: "SMB", hubspotValue: "SMB", rules: {} },
  { id: "enterprise", label: "Enterprise", hubspotValue: "Enterprise", rules: {} },
];

export const DEFAULT_SEGMENT: SegmentId = SEGMENTS[0].id;

/** The segment named in the address bar (?segment=), or the default. */
export function readSegment(value: string | null | undefined): SegmentId {
  return SEGMENTS.find((s) => s.id === value)?.id ?? DEFAULT_SEGMENT;
}

/** Which segment a deal's deal_segment puts it in, or null when it is empty or unknown. */
export function segmentOf(dealSegment: string | null | undefined): SegmentId | null {
  const v = dealSegment?.trim();
  if (!v) return null;
  return SEGMENTS.find((s) => s.hubspotValue === v)?.id ?? null;
}

/** The deals in one segment, and how many deals are in no segment. */
export function splitBySegment<T extends { deal_segment: string | null }>(deals: T[], segment: SegmentId): { inSegment: T[]; noSegment: number } {
  const inSegment: T[] = [];
  let noSegment = 0;
  for (const d of deals) {
    const s = segmentOf(d.deal_segment);
    if (s === segment) inSegment.push(d);
    else if (s === null) noSegment++;
  }
  return { inSegment, noSegment };
}
