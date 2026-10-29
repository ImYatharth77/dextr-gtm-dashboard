import { connection } from "next/server";
import { Suspense } from "react";
import { Loading } from "@/components/loading";
import { mySections, requireSection } from "@/lib/auth";
import { loadHome } from "@/lib/home/load";
import { DataChecks } from "./data-checks";
import { DeliverySection } from "./delivery-section";
import { HomeView } from "./home-view";
import { ZonesSection, type ZoneSearch } from "./zones-section";

type Search = Promise<ZoneSearch>;

async function Home({ searchParams }: { searchParams: Search }) {
  const { from, to } = await searchParams;
  await connection();
  // Home is the Sales home: anyone without Sales goes to their own first section.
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

async function Delivery() {
  await connection();
  if (!(await mySections()).includes("delivery")) return null;
  return <DeliverySection />;
}

export default function HomePage({ searchParams }: { searchParams: Search }) {
  return (
    <>
      <Suspense fallback={<Loading label="Loading the team's numbers" lines={6} />}>
        <Home searchParams={searchParams} />
      </Suspense>
      <Suspense fallback={null}>
        <Zones searchParams={searchParams} />
      </Suspense>
      <Suspense fallback={null}>
        <Delivery />
      </Suspense>
    </>
  );
}
