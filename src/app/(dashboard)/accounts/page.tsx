import type { Metadata } from "next";
import { ComingSoon } from "@/components/coming-soon";

export const metadata: Metadata = { title: "Accounts" };

export default function AccountsPage() {
  return (
    <ComingSoon title="Accounts" phase="phase 5">
      Search any company and see one timeline of every call, email, meeting, note and stage change, pulled live from
      HubSpot and Aircall.
    </ComingSoon>
  );
}
