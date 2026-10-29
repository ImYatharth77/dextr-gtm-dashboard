// Company home: the money and the lifecycle across Sales, Delivery and
// Customers, built from what those sections already build. Pure, so every
// rule is unit-tested (build.test.ts); lib/company/load.ts does the reading.
//
// MRR is a deal's Amount (the monthly fee). A live customer's current MRR is
// the Amount on its CS deal, which customer success keeps up to date.

import { pacificMonthKey } from "@/lib/time/pacific";

export type SaleInput = {
  id: number;
  name: string;
  /** Open, Closed Won or Closed Lost in the Sales Pipeline. */
  status: "open" | "won" | "lost";
  amount: number | null;
  /** An upsell to a live customer (HubSpot Deal type Existing business). */
  expansion: boolean;
  wonAt: string | null;
  companyIds: number[];
};

export type ProjectInput = { id: number; name: string; done: boolean; salesDealId: number | null; deliveryOwner: string | null; warnings: string[] };

export type CustomerInput = {
  id: number;
  name: string;
  churned: boolean;
  atRisk: boolean;
  /** The CS deal's Amount: current MRR. */
  amount: number | null;
  /** When it last entered Churned. */
  churnedAt: string | null;
  companyId: number | null;
  onboardingDealId: number | null;
  owner: string | null;
  warnings: string[];
};

export type SalesAttention = { id: number; name: string; owner: string; issues: string[]; level: 1 | 2 | 3; urgency: number };

export type BuildInput = {
  sales: SaleInput[];
  projects: ProjectInput[];
  /** Won deals with no onboarding deal yet (Delivery → Waiting). */
  wonWaiting: { id: number; name: string; owner: string | null; daysSinceWon: number | null }[];
  customers: CustomerInput[];
  /** Onboarding deals handed to CS with no CS deal yet (Customers → Waiting). */
  handedWaiting: { id: number; name: string; deliveryOwner: string | null; daysSinceHanded: number | null }[];
  /** This month's sales forecast, in ACV. */
  forecast: { closed: number; expected: number; target: number };
  salesAttention: SalesAttention[];
  now: Date;
};

export type Team = "sales" | "delivery" | "customers";
/** Customers carry their company, for the customer page. */
export type AttentionItem = { team: Team; id: number; name: string; owner: string | null; issues: string[]; companyId?: number | null };

export type CompanyData = {
  month: string;
  money: {
    liveMrr: number;
    liveCustomers: number;
    /** Current customers whose CS deal has no Amount, so Live MRR leaves them out. */
    liveWithoutAmount: number;
    contractedMrr: number;
    contractedDeals: number;
    contractedWithoutAmount: number;
    netNew: { newMrr: number; expansionMrr: number; churnedMrr: number; net: number; newDeals: number; expansionDeals: number; churnedCustomers: number };
    forecast: BuildInput["forecast"];
  };
  /** Left to right: where every deal and customer is now. */
  lifecycle: { key: string; label: string; count: number; mrr: number | null; team: Team; warn?: boolean }[];
  gaps: { wonWaiting: BuildInput["wonWaiting"]; handedWaiting: BuildInput["handedWaiting"] };
  attention: AttentionItem[];
};

/** How many urgent sales deals the attention list shows. */
export const SALES_ATTENTION_LIMIT = 8;

const sum = (xs: (number | null)[]) => xs.reduce<number>((a, x) => a + (x ?? 0), 0);

export function buildCompany(input: BuildInput): CompanyData {
  const month = pacificMonthKey(input.now);
  const inMonth = (at: string | null) => !!at && pacificMonthKey(at) === month;
  const projectById = new Map(input.projects.map((p) => [p.id, p]));
  const current = input.customers.filter((c) => !c.churned);

  // The customers a won sales deal became: through its onboarding deal, or a company they share.
  const customersOf = (s: SaleInput) =>
    input.customers.filter((c) => (c.onboardingDealId !== null && projectById.get(c.onboardingDealId)?.salesDealId === s.id) || (c.companyId !== null && s.companyIds.includes(c.companyId)));
  // Contracted, not live: won new business whose customer isn't live yet (and hasn't churned).
  const contracted = input.sales.filter((s) => s.status === "won" && !s.expansion && customersOf(s).length === 0);

  const wonThisMonth = input.sales.filter((s) => s.status === "won" && inMonth(s.wonAt));
  const newDeals = wonThisMonth.filter((s) => !s.expansion);
  const expansionDeals = wonThisMonth.filter((s) => s.expansion);
  const churnedThisMonth = input.customers.filter((c) => c.churned && inMonth(c.churnedAt));
  const newMrr = sum(newDeals.map((s) => s.amount));
  const expansionMrr = sum(expansionDeals.map((s) => s.amount));
  const churnedMrr = sum(churnedThisMonth.map((c) => c.amount));

  const open = input.sales.filter((s) => s.status === "open");
  const onboarding = input.projects.filter((p) => !p.done);
  const atRisk = current.filter((c) => c.atRisk);

  const salesItems: AttentionItem[] = [...input.salesAttention]
    .filter((d) => d.level === 3)
    .sort((a, b) => b.urgency - a.urgency)
    .slice(0, SALES_ATTENTION_LIMIT)
    .map((d) => ({ team: "sales", id: d.id, name: d.name, owner: d.owner, issues: d.issues }));
  const deliveryItems: AttentionItem[] = onboarding.filter((p) => p.warnings.length).map((p) => ({ team: "delivery", id: p.id, name: p.name, owner: p.deliveryOwner, issues: p.warnings }));
  const customerItems: AttentionItem[] = current.filter((c) => c.warnings.length).map((c) => ({ team: "customers", id: c.id, name: c.name, owner: c.owner, issues: c.warnings, companyId: c.companyId }));

  return {
    month,
    money: {
      liveMrr: sum(current.map((c) => c.amount)),
      liveCustomers: current.length,
      liveWithoutAmount: current.filter((c) => c.amount === null).length,
      contractedMrr: sum(contracted.map((s) => s.amount)),
      contractedDeals: contracted.length,
      contractedWithoutAmount: contracted.filter((s) => s.amount === null).length,
      netNew: { newMrr, expansionMrr, churnedMrr, net: newMrr + expansionMrr - churnedMrr, newDeals: newDeals.length, expansionDeals: expansionDeals.length, churnedCustomers: churnedThisMonth.length },
      forecast: input.forecast,
    },
    lifecycle: [
      { key: "pipeline", label: "Open pipeline", count: open.length, mrr: sum(open.map((s) => s.amount)), team: "sales" },
      { key: "won_waiting", label: "Won, not started", count: input.wonWaiting.length, mrr: null, team: "delivery", warn: input.wonWaiting.length > 0 },
      { key: "onboarding", label: "In onboarding", count: onboarding.length, mrr: null, team: "delivery" },
      { key: "handed_waiting", label: "Handed to CS, no CS deal", count: input.handedWaiting.length, mrr: null, team: "customers", warn: input.handedWaiting.length > 0 },
      { key: "live", label: "Live customers", count: current.length, mrr: sum(current.map((c) => c.amount)), team: "customers" },
      { key: "at_risk", label: "At risk", count: atRisk.length, mrr: sum(atRisk.map((c) => c.amount)), team: "customers", warn: atRisk.length > 0 },
    ],
    gaps: { wonWaiting: input.wonWaiting, handedWaiting: input.handedWaiting },
    attention: [...customerItems, ...deliveryItems, ...salesItems],
  };
}
