import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { Loading } from "@/components/loading";
import { mySections } from "@/lib/auth";
import { loadCustomers } from "@/lib/customers/load";
import { CustomersScreen } from "./customers-screen";

export const metadata: Metadata = { title: "Customers" };

// Customers: every deal in the CS Pipeline with its checklist of asks.
async function AllCustomers() {
  // Per-request data: render at request time, never at build.
  await connection();
  const [{ customers, waiting, stages }, sections] = await Promise.all([loadCustomers(), mySections()]);
  return <CustomersScreen customers={customers} waiting={waiting} stages={stages} canSeeDelivery={sections.includes("delivery")} />;
}

export default function CustomersPage() {
  return (
    <Suspense fallback={<Loading label="Loading customers" lines={8} />}>
      <AllCustomers />
    </Suspense>
  );
}
