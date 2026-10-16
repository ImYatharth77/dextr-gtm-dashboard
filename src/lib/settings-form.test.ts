import { describe, expect, it } from "vitest";
import { DEFAULT_FORECAST_SETTINGS } from "@/lib/forecast/engine";
import { DEFAULT_FUNNEL, DEFAULT_RIGOR } from "@/lib/settings";
import { parseSettingsForm, STAGE_FIELDS, TIMING_FIELDS } from "./settings-form";

// A form filled with today's defaults, as the Settings screen renders it.
function defaultFields(): Record<string, string> {
  const f: Record<string, string> = {};
  for (const s of STAGE_FIELDS) {
    const st = DEFAULT_FORECAST_SETTINGS.stages[s.key];
    f[`stage.${s.key}.probability`] = String(st.probability * 100);
    if (s.hasDays) f[`stage.${s.key}.typicalDays`] = String(st.typicalDays);
  }
  for (const t of TIMING_FIELDS) f[`timing.${t.key}`] = String(DEFAULT_FORECAST_SETTINGS.timing[t.key] * 100);
  DEFAULT_FORECAST_SETTINGS.rampTargets.rep.forEach((v, i) => (f[`ramp.rep.${i + 1}`] = String(v)));
  DEFAULT_FORECAST_SETTINGS.rampTargets.enterprise.forEach((v, i) => (f[`ramp.enterprise.${i + 1}`] = String(v)));
  f.missingAmountMonthly = "300";
  for (const [k, v] of Object.entries(DEFAULT_FUNNEL)) f[`funnel.${k}`] = String(Math.round(v * 100));
  DEFAULT_RIGOR.touchWarningDays.forEach((v, i) => (f[`rigor.touch.${i + 1}`] = String(v)));
  f["rigor.stuckDays"] = "7";
  f["rigor.pastDueDays"] = "30";
  f["team.167992833.fullName"] = "Raghu Ramdas";
  f["team.167992833.displayName"] = "Raghu";
  f["team.167992833.role"] = "rep";
  f["team.167992833.rampStart"] = "2026-09";
  f["team.167992833.email"] = " Raghu@Dextr.ai ";
  f["team.166482051.fullName"] = "Angel Kelchev";
  f["team.166482051.displayName"] = "Angel";
  f["team.166482051.role"] = "leadership";
  f["team.166482051.rampStart"] = "";
  return f;
}

describe("parseSettingsForm", () => {
  it("round-trips today's defaults exactly", () => {
    const r = parseSettingsForm(defaultFields());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.forecast).toEqual(DEFAULT_FORECAST_SETTINGS);
    expect(r.value.funnel).toEqual(DEFAULT_FUNNEL);
    expect(r.value.rigor).toEqual(DEFAULT_RIGOR);
    expect(r.value.team).toEqual([
      { ownerId: 167992833, fullName: "Raghu Ramdas", displayName: "Raghu", email: "raghu@dextr.ai", role: "rep", rampStartMonth: "2026-09-01" },
      { ownerId: 166482051, fullName: "Angel Kelchev", displayName: "Angel", email: null, role: "leadership", rampStartMonth: null },
    ]);
  });

  it("accepts a % sign, dollar signs and commas", () => {
    const f = defaultFields();
    f["stage.demo_held.probability"] = "45%";
    f["ramp.rep.1"] = "$36,500";
    const r = parseSettingsForm(f);
    expect(r.ok && r.value.forecast.stages.demo_held.probability).toBe(0.45);
    expect(r.ok && r.value.forecast.rampTargets.rep[0]).toBe(36_500);
  });

  it("explains every invalid value and saves nothing", () => {
    const f = defaultFields();
    f["stage.demo_held.probability"] = "140";
    f["stage.negotiations.typicalDays"] = "0";
    f["timing.on_pace"] = "";
    f["ramp.rep.3"] = "1000";
    f["rigor.touch.2"] = "2";
    f["team.167992833.rampStart"] = "October";
    const r = parseSettingsForm(f);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors).toEqual([
      "Demo Held chance of closing must be a percentage from 0 to 100.",
      "Negotiations typical days to close must be a whole number of at least 1.",
      "On pace (lands this month) must be a percentage from 0 to 100.",
      "Sales rep ramp targets shouldn't go down from one month to the next.",
      "Last touch warning levels must go up, for example 3, 7, 10.",
      "Raghu Ramdas's ramp start must be a month like 2026-10.",
      "Raghu Ramdas is a sales rep, so they need a ramp start month.",
    ]);
  });

  it("rejects an unknown role and clears ramp months for non-sellers", () => {
    const f = defaultFields();
    f["team.166482051.rampStart"] = "2026-10";
    let r = parseSettingsForm(f);
    expect(r.ok && r.value.team[1].rampStartMonth).toBeNull();
    f["team.166482051.role"] = "boss";
    r = parseSettingsForm(f);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.errors).toContain("Angel Kelchev has an unknown role.");
  });

  it("fills a missing display name from the first name", () => {
    const f = defaultFields();
    f["team.167992833.displayName"] = "";
    const r = parseSettingsForm(f);
    expect(r.ok && r.value.team[0].displayName).toBe("Raghu");
  });
});

describe("new people with no role yet", () => {
  it("are skipped, not saved as hidden, even with a blank name", () => {
    const f = defaultFields();
    f["team.169999999.fullName"] = "";
    f["team.169999999.displayName"] = "";
    f["team.169999999.role"] = "";
    f["team.169999999.rampStart"] = "";
    const r = parseSettingsForm(f);
    expect(r.ok).toBe(true);
    expect(r.ok && r.value.team.map((t) => t.ownerId)).toEqual([167992833, 166482051]);
  });

  it("are validated once a role is picked", () => {
    const f = defaultFields();
    f["team.169999999.fullName"] = "";
    f["team.169999999.role"] = "rep";
    f["team.169999999.rampStart"] = "2026-11";
    const r = parseSettingsForm(f);
    expect(!r.ok && r.errors).toContain("Someone in the team list has no name.");
  });
});
