import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { Loading } from "@/components/loading";
import { mySections } from "@/lib/auth";
import { loadCustomers } from "@/lib/customers/load";
import { CustomersScreen } from "./customers-screen";

export const metadata: Metadata = { title: "Customer Success" };

type Search = Promise<{ company?: string }>;

// Customer Success: every deal in the CS Pipeline with its checklist of asks
// and its quarterly checklist.
async function AllCustomers() {
  // Per-request data: render at request time, never at build.
  await connection();
  const [{ customers, waiting, stages, tasks, checklists }, sections] = await Promise.all([loadCustomers(), mySections()]);
  return <CustomersScreen customers={customers} waiting={waiting} stages={stages} tasks={tasks} checklists={checklists} canSeeDelivery={sections.includes("delivery")} />;
}

async function Content({ searchParams }: { searchParams: Search }) {
  // A customer's page became the account page; old links keep working.
  const { company } = await searchParams;
  if (company && /^\d+$/.test(company)) redirect(`/account?company=${company}`);
  return (
    <Suspense fallback={<Loading label="Loading customers" lines={8} />}>
      <AllCustomers />
    </Suspense>
  );
}

export default function CustomersPage({ searchParams }: { searchParams: Search }) {
  return (
    <Suspense fallback={<Loading label="Loading customers" lines={6} />}>
      <Content searchParams={searchParams} />
    </Suspense>
  );
}
