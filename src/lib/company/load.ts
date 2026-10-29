import "server-only";
import { cache } from "react";
import { attentionQueue } from "@/lib/activity/attention";
import { loadActivity } from "@/lib/activity/load";
import { requireSection } from "@/lib/auth";
import { WARNING_LABELS as CUSTOMER_WARNINGS } from "@/lib/customers/build";
import { AT_RISK_STAGE, loadCustomers } from "@/lib/customers/load";
import { EXPANSION, readCsDeals, readDealLinks, readDeals, readStageHistory } from "@/lib/data/base";
import { WARNING_LABELS as DELIVERY_WARNINGS } from "@/lib/delivery/build";
import { loadDelivery } from "@/lib/delivery/load";
import { loadForecastView } from "@/lib/forecast/load";
import { buildCompany, type CompanyData } from "./build";

// The CS Pipeline's Churned stage.
export const CHURNED_STAGE = "4520909509";

/** Everything Company home shows, from what Sales, Delivery and Customers build. */
export const loadCompany = cache(async (now: Date = new Date()): Promise<CompanyData> => {
  await requireSection("company");
  const [deals, history, links, csDeals, delivery, customers, view, activity] = await Promise.all([
    readDeals(),
    readStageHistory(),
    readDealLinks(),
    readCsDeals(),
    loadDelivery(now),
    loadCustomers(now),
    loadForecastView(now),
    loadActivity(now),
  ]);

  const lastEntry = new Map<string, string>();
  for (const h of history) {
    const key = `${h.deal_id}:${h.stage_id}`;
    if (!lastEntry.has(key) || h.entered_at > lastEntry.get(key)!) lastEntry.set(key, h.entered_at);
  }
  const companies = new Map<number, number[]>();
  for (const l of links) if (l.to_type === "company") (companies.get(l.from_id) ?? companies.set(l.from_id, []).get(l.from_id)!).push(l.to_id);
  const amountOf = new Map(csDeals.map((d) => [d.id, d.amount]));

  return buildCompany({
    sales: deals.map((d) => ({
      id: d.id,
      name: d.name ?? `Deal ${d.id}`,
      status: d.stage_id === "closedwon" ? "won" : d.stage_id === "closedlost" ? "lost" : "open",
      amount: d.amount,
      expansion: d.deal_type === EXPANSION,
      wonAt: lastEntry.get(`${d.id}:closedwon`) ?? null,
      companyIds: companies.get(d.id) ?? [],
    })),
    projects: delivery.projects.map((p) => ({ id: p.id, name: p.name, done: p.done, salesDealId: p.salesDeal?.id ?? null, deliveryOwner: p.deliveryOwner, warnings: p.warnings.map((w) => DELIVERY_WARNINGS[w]) })),
    wonWaiting: delivery.waiting.map((w) => ({ id: w.id, name: w.name, owner: w.owner, daysSinceWon: w.daysSinceWon })),
    customers: customers.customers.map((c) => ({
      id: c.id,
      name: c.name,
      churned: c.churned,
      atRisk: c.stageId === AT_RISK_STAGE,
      amount: amountOf.get(c.id) ?? null,
      churnedAt: lastEntry.get(`${c.id}:${CHURNED_STAGE}`) ?? null,
      companyId: c.companyId,
      onboardingDealId: c.onboardingDeal?.id ?? null,
      owner: c.owner,
      warnings: c.warnings.map((w) => CUSTOMER_WARNINGS[w]),
    })),
    handedWaiting: customers.waiting.map((w) => ({ id: w.id, name: w.name, deliveryOwner: w.deliveryOwner, daysSinceHanded: w.daysSinceHanded })),
    forecast: { closed: view.forecast.company.closed, expected: view.forecast.company.expected, target: view.forecast.company.target },
    salesAttention: attentionQueue(
      activity.deals.map((d) => ({ ...d, pushed: d.pushed !== null })),
      activity.rigor,
    ).flatMap((g) => g.deals.map((a) => ({ id: a.deal.id, name: a.deal.name, owner: a.deal.owner, issues: a.fixes.map((f) => f.label), level: Math.max(...a.fixes.map((f) => f.level)) as 1 | 2 | 3, urgency: a.urgency }))),
    now,
  });
});
