import type { Metadata } from "next";
import { ComingSoon } from "@/components/coming-soon";

export const metadata: Metadata = { title: "Pipeline" };

export default function PipelinePage() {
  return (
    <ComingSoon title="Pipeline and forecast" phase="phase 5, using the forecast engine from phase 4">
      The monthly forecast by rep (closed, expected, ceiling against ramp target), every open deal with its timing
      status, and open pipeline by stage.
    </ComingSoon>
  );
}
