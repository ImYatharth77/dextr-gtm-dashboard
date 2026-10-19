// Settings other than the forecast's (those live in lib/forecast): their
// shapes, labels and starting values. Plain values, safe in the browser; the
// server reads them with lib/settings-load.ts.

export type FunnelBaselines = {
  attempted_to_connected: number;
  connected_to_qualified: number;
  qualified_to_demo: number;
  /** Booked demos that happen (Demo Scheduled to Demo Held). */
  demo_scheduled_to_held: number;
  demo_to_close: number;
};

export const DEFAULT_FUNNEL: FunnelBaselines = {
  attempted_to_connected: 0.75,
  connected_to_qualified: 0.1,
  qualified_to_demo: 0.4,
  // Not in the spec; a starting point to adjust in Settings.
  demo_scheduled_to_held: 0.7,
  demo_to_close: 0.33,
};

export const FUNNEL_LABELS: Record<keyof FunnelBaselines, string> = {
  attempted_to_connected: "Attempted to connected",
  connected_to_qualified: "Connected to qualified",
  qualified_to_demo: "Qualified to demo booked",
  demo_scheduled_to_held: "Demo booked to demo held",
  demo_to_close: "Demo held to closed",
};

export type RigorSettings = {
  /** Days since last touch at which a deal turns amber, then orange, then red. */
  touchWarningDays: [number, number, number];
  /** More than this many days in one stage is "stuck". */
  stuckDays: number;
  /** More than this many days after entering Demo Held without closing is "past due". */
  pastDueDaysAfterDemoHeld: number;
};

export const DEFAULT_RIGOR: RigorSettings = { touchWarningDays: [3, 7, 10], stuckDays: 7, pastDueDaysAfterDemoHeld: 30 };
