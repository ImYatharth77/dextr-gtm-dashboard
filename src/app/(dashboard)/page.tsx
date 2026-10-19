import { connection } from "next/server";
import { Suspense } from "react";
import { Loading } from "@/components/loading";
import { loadHome } from "@/lib/home/load";
import { HomeView } from "./home-view";

type Search = Promise<{ from?: string; to?: string }>;

async function Home({ searchParams }: { searchParams: Search }) {
  const { from, to } = await searchParams;
  await connection();
  const data = await loadHome(new Date(), from, to);
  return <HomeView key={data.custom ? `${from}|${to}` : "presets"} {...data} />;
}

export default function HomePage({ searchParams }: { searchParams: Search }) {
  return (
    <Suspense fallback={<Loading label="Loading the team's numbers" lines={6} />}>
      <Home searchParams={searchParams} />
    </Suspense>
  );
}
