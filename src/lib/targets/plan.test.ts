import { describe, expect, it } from "vitest";
import { closeRate, companyTarget, gap, keepManualSellers, lineTarget, matchOwners, ownerClash, parsePlan, planMonths, readDate, readMoney, readMonth, readRate, readTsv, sellerTarget, workingDaysLeft, type SalesPlan } from "./plan";

const TEAM = [
  { ownerId: 1, fullName: "Alex Woolsey" },
  { ownerId: 2, fullName: "Bill Green" },
  { ownerId: 3, fullName: "Raghu Ramdas" },
  { ownerId: 4, fullName: "Divya Arora" },
  { ownerId: 5, fullName: "Sajid Shariff" },
  { ownerId: 6, fullName: "Angel Kelchev" },
];

// As Excel and Google Sheets copy the model's Revenue sheet (formatted text, tabs between cells).
const PASTE = [
  "Seller / Channel\tSegment\tStart Date\tRamp (mo)\tAnnual Quota - Start\tAnnual Quota - Dec 2027\tAttainment\tAverage ARR / Customer\tDemo-to-Close\tNotes\tSep-26\tOct-26\tNov-26",
  "Alexandra Woolsey\tEnterprise\t09/16/2026\t3\t$600,000\t$2,000,000\t65.0%\t$50,000\t20%\t50% standard-deal focus initially\t$21,125\t$28,167\t$42,611",
  "Bill Green\tEnterprise\t10/30/2026\t3\t$600,000\t$2,000,000\t65.0%\t$50,000\t20%\t\t-\t$24,411\t$31,958",
  "Raghu Ramdas\tSMB\t09/06/2026\t3\t$600,000\t$600,000\t65.0%\t$3,600\t20%\tOffshore AE\t$21,125\t$24,375\t$32,500",
  "Offshore AE 3\tSMB\t11/01/2026\t3\t$600,000\t$600,000\t65.0%\t$3,600\t20%\t\t-\t-\t$21,125",
  "Sajid / Angel — PMS & Direct\tChannel\t10/01/2026\t3\t$600,000\t$1,200,000\t65.0%\t$12,000\t20%\t\t-\t$21,125\t$24,375",
  "\t\t\t\t\t\t\t\t\t\t\t\t",
  "Capacity KPI\tSegment\tStart Date\tRamp\tQuota",
].join("\n");

describe("reading cells", () => {
  it("months in the formats a spreadsheet shows", () => {
    expect(readMonth("Sep-26")).toBe("2026-09");
    expect(readMonth("Dec 2027")).toBe("2027-12");
    expect(readMonth("September 2026")).toBe("2026-09");
    expect(readMonth("9/1/2026")).toBe("2026-09");
    expect(readMonth("2026-09-01")).toBe("2026-09");
    expect(readMonth("2026-09-01 00:00:00")).toBe("2026-09");
    expect(readMonth("Notes")).toBeNull();
    expect(readMonth("13/1/2026")).toBeNull();
  });
  it("quoted cells keep their tabs, line breaks and quotes", () => {
    expect(readTsv('a\t"two\nlines"\tc\r\nd\t"say ""hi"""\t')).toEqual([
      ["a", "two\nlines", "c"],
      ["d", 'say "hi"', ""],
    ]);
  });
  it("money, rates and dates", () => {
    expect(readMoney("$21,125")).toBe(21125);
    expect(readMoney("-")).toBe(0);
    expect(readMoney("($500)")).toBe(-500);
    expect(readMoney("abc")).toBeNull();
    expect(readRate("20%")).toBe(0.2);
    expect(readRate("0.2")).toBe(0.2);
    expect(readRate("0%")).toBeNull();
    expect(readDate("09/16/2026")).toBe("2026-09-16");
    expect(readDate("2026-09-16")).toBe("2026-09-16");
    expect(readDate("9/16/26")).toBe("2026-09-16");
    expect(readDate("Sep 16, 2026")).toBe("2026-09-16");
  });
});

describe("matchOwners", () => {
  it("matches by full name, by last name with a shortened first name, and splits a shared channel", () => {
    expect(matchOwners("Bill Green", TEAM)).toEqual([2]);
    expect(matchOwners("Alexandra Woolsey", TEAM)).toEqual([1]);
    expect(matchOwners("Sajid / Angel — PMS & Direct", TEAM)).toEqual([5, 6]);
  });
  it("an unhired seat or an unknown name matches nobody", () => {
    expect(matchOwners("Offshore AE 3", TEAM)).toEqual([]);
    expect(matchOwners("Priya Shah", TEAM)).toEqual([]);
  });
  it("a shared line with a name it can't match matches nobody, not just the one it can", () => {
    expect(matchOwners("Sajid / Priya — PMS & Direct", TEAM)).toEqual([]);
    expect(matchOwners("Sajid / Angel—PMS & Direct", TEAM)).toEqual([5, 6]);
    expect(matchOwners("Sajid / Angel (PMS & Direct)", TEAM)).toEqual([5, 6]);
  });
  it("won't guess between two people with the same first name", () => {
    expect(matchOwners("Alex", [...TEAM, { ownerId: 9, fullName: "Alex Ramirez" }])).toEqual([]);
  });
});

describe("parsePlan", () => {
  it("reads every seller row, stopping at the blank row", () => {
    const r = parsePlan(PASTE, TEAM);
    if ("error" in r) throw new Error(r.error);
    expect(r.lines.map((l) => [l.name, l.ownerIds])).toEqual([
      ["Alexandra Woolsey", [1]],
      ["Bill Green", [2]],
      ["Raghu Ramdas", [3]],
      ["Offshore AE 3", []],
      ["Sajid / Angel — PMS & Direct", [5, 6]],
    ]);
    expect(r.lines[0]).toMatchObject({ segment: "Enterprise", startDate: "2026-09-16", avgArr: 50000, demoToClose: 0.2, months: { "2026-09": 21125, "2026-10": 28167, "2026-11": 42611 } });
    expect(r.lines[1].months["2026-09"]).toBe(0);
  });
  it("explains what's wrong with a bad paste", () => {
    expect(parsePlan("just some text", TEAM)).toEqual({ error: expect.stringContaining("header row") });
    expect(parsePlan(PASTE.replace("$42,611", "lots"), TEAM)).toEqual({ error: expect.stringContaining("Alexandra Woolsey") });
    const dup = PASTE.split("\n");
    dup.splice(2, 0, dup[1]);
    expect(parsePlan(dup.join("\n"), TEAM)).toEqual({ error: expect.stringContaining("twice") });
    expect(parsePlan(PASTE.replace("Nov-26", "Oct-26"), TEAM)).toEqual({ error: expect.stringContaining("two columns") });
  });
  it("a note with a line break in it doesn't drop the row", () => {
    const r = parsePlan(PASTE.replace("\tOffshore AE\t", '\t"Offshore\nAE"\t'), TEAM);
    if ("error" in r) throw new Error(r.error);
    expect(r.lines.find((l) => l.name === "Raghu Ramdas")!.months["2026-11"]).toBe(32500);
  });
  it("a row cut short is an error, not a seller with no target", () => {
    const rows = PASTE.split("\n");
    rows[3] = rows[3].split("\t").slice(0, 11).join("\t");
    expect(parsePlan(rows.join("\n"), TEAM)).toEqual({ error: expect.stringContaining("Raghu Ramdas") });
  });
  it("stops at a total row instead of counting it as a seller", () => {
    const rows = PASTE.split("\n");
    rows.splice(6, 0, "Total New ARR\t\t\t\t\t\t\t\t\t\t$42,250\t$97,953\t$152,569");
    const r = parsePlan(rows.join("\n"), TEAM);
    if ("error" in r) throw new Error(r.error);
    expect(r.lines).toHaveLength(5);
  });
});

describe("keepManualSellers", () => {
  it("keeps sellers picked by hand for lines still in the plan, and nothing else", () => {
    const r = parsePlan(PASTE, TEAM);
    if ("error" in r) throw new Error(r.error);
    const previous: SalesPlan = {
      lines: [
        { ...r.lines[3], ownerIds: [4], manual: true }, // Offshore AE 3, filled by Divya
        { ...r.lines[0], ownerIds: [9] }, // automatic: re-matched
        { ...r.lines[1], key: "gone", ownerIds: [2], manual: true },
      ],
      importedAt: null,
      importedBy: null,
    };
    const next = keepManualSellers(r.lines, previous);
    expect(next.map((l) => [l.name, l.ownerIds, !!l.manual])).toEqual([
      ["Alexandra Woolsey", [1], false],
      ["Bill Green", [2], false],
      ["Raghu Ramdas", [3], false],
      ["Offshore AE 3", [4], true],
      ["Sajid / Angel — PMS & Direct", [5, 6], false],
    ]);
  });
});

describe("ownerClash", () => {
  it("finds a seller on two lines", () => {
    const r = parsePlan(PASTE, TEAM);
    if ("error" in r) throw new Error(r.error);
    const name = (id: number) => TEAM.find((p) => p.ownerId === id)!.fullName;
    expect(ownerClash(r.lines, name)).toBeNull();
    const lines = r.lines.map((l) => (l.name === "Offshore AE 3" ? { ...l, ownerIds: [5] } : l));
    expect(ownerClash(lines, name)).toContain("Sajid Shariff is on two lines");
  });
});

describe("targets", () => {
  const r = parsePlan(PASTE, TEAM);
  if ("error" in r) throw new Error(r.error);
  const plan: SalesPlan = { lines: r.lines, importedAt: null, importedBy: null };

  it("a seller's own target, not a channel they share", () => {
    expect(sellerTarget(plan, 1, "2026-11")).toBe(42611);
    expect(sellerTarget(plan, 5, "2026-11")).toBeNull();
    expect(sellerTarget(plan, 4, "2026-11")).toBeNull();
    expect(sellerTarget(plan, 1, "2028-01")).toBeNull();
  });
  it("the company target counts every line, unhired seats too", () => {
    expect(companyTarget(plan, "2026-11")).toBe(42611 + 31958 + 32500 + 21125 + 24375);
    expect(companyTarget(plan, "2028-01")).toBe(0);
    expect(planMonths(plan)).toEqual(["2026-09", "2026-10", "2026-11"]);
    expect(lineTarget(plan.lines[3], "2026-10")).toBe(0);
  });
});

describe("shortfall", () => {
  it("uses the seller's own demo-to-close rate once there are enough demos", () => {
    expect(closeRate({ demos: 30, won: 9 }, 0.2)).toEqual({ rate: 0.3, from: "actual", demos: 30 });
    expect(closeRate({ demos: 8, won: 4 }, 0.2)).toEqual({ rate: 0.2, from: "model", demos: 8 });
    expect(closeRate({ demos: 30, won: 0 }, 0.2)).toEqual({ rate: 0, from: "actual", demos: 30 });
    expect(closeRate({ demos: 3, won: 1 }, null)).toBeNull();
  });
  it("turns the gap into customers, demos and demos a working day", () => {
    const g = gap({ target: 32500, closed: 18000, avgArr: 3600, rate: { rate: 0.2, from: "model", demos: 0 }, workingDaysLeft: 5 });
    expect(g).toMatchObject({ short: 14500, customers: 5, demos: 25, demosPerDay: 5 });
  });
  it("nothing to do once the target is met; unknowns stay unknown", () => {
    expect(gap({ target: 10000, closed: 12000, avgArr: 3600, rate: null, workingDaysLeft: 5 })).toMatchObject({ short: 0, customers: 0, demos: 0, demosPerDay: 0 });
    expect(gap({ target: 10000, closed: 0, avgArr: null, rate: null, workingDaysLeft: 5 })).toMatchObject({ short: 10000, customers: null, demos: null, demosPerDay: null });
    expect(gap({ target: 10000, closed: 0, avgArr: 5000, rate: null, workingDaysLeft: 0 })).toMatchObject({ customers: 2, demos: null, demosPerDay: null });
  });
  it("no demo count at a real 0% rate", () => {
    expect(gap({ target: 10000, closed: 0, avgArr: 5000, rate: { rate: 0, from: "actual", demos: 30 }, workingDaysLeft: 5 })).toMatchObject({ customers: 2, demos: null });
  });
  it("counts working days left in the month, today included", () => {
    expect(workingDaysLeft("2026-11-24")).toBe(5); // Tue 24 to Mon 30
    expect(workingDaysLeft("2026-11-28")).toBe(1); // Sat 28: only Mon 30
    expect(workingDaysLeft("2026-11-01")).toBe(21);
  });
});
