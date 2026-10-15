import type { Metadata } from "next";
import { ComingSoon } from "@/components/coming-soon";

export const metadata: Metadata = { title: "Activity" };

export default function ActivityPage() {
  return (
    <ComingSoon title="Activity" phase="phase 5">
      Every deal in HubSpot with its last touch, days since, next step and flags (no recent touch, no next step, no
      follow-up after demo, stuck more than 7 days), plus the data checks for calls and emails missing from HubSpot.
    </ComingSoon>
  );
}
