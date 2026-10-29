import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { Loading } from "@/components/loading";
import { mySections, requireSection } from "@/lib/auth";
import { loadHome } from "@/lib/home/load";
import { DataChecks } from "../../data-checks";
import { HomeView } from "../../home-view";
import { ZonesSection, type ZoneSearch } from "../../zones-section";

export const metadata: Metadata = { title: "GTM" };

type Search = Promise<ZoneSearch>;

async function Home({ searchParams }: { searchParams: Search }) {
  const { from, to } = await searchParams;
  await connection();
  // The GTM overview: anyone without GTM goes to their own first section.
  await requireSection("sales");
  const data = await loadHome(new Date(), from, to);
  return (
    <HomeView
      key={data.custom ? `${from}|${to}` : "presets"}
      {...data}
      dataChecks={
        <Suspense fallback={<Loading label="Loading data checks" />}>
          <DataChecks />
        </Suspense>
      }
    />
  );
}

async function Zones({ searchParams }: { searchParams: Search }) {
  const search = await searchParams;
  await connection();
  if (!(await mySections()).includes("sales")) return null;
  return <ZonesSection search={search} />;
}

export default function GtmPage({ searchParams }: { searchParams: Search }) {
  return (
    <>
      <Suspense fallback={<Loading label="Loading the team's numbers" lines={6} />}>
        <Home searchParams={searchParams} />
      </Suspense>
      <Suspense fallback={null}>
        <Zones searchParams={searchParams} />
      </Suspense>
    </>
  );
}
