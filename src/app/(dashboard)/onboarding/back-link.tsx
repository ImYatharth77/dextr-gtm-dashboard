"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";

/** Where the Onboarding screen remembers its view and filters, for the way back from a project. */
export const LIST_KEY = "onboarding:list";

/** "← Back to onboarding": back to the view and filters you were on, or the board. */
export function BackLink() {
  const router = useRouter();
  return (
    <Link
      href="/onboarding"
      className="back-link"
      onClick={(e) => {
        let saved: string | null = null;
        try {
          saved = sessionStorage.getItem(LIST_KEY);
        } catch {
          // Storage blocked: plain /onboarding.
        }
        // Only ever an /onboarding list address this tab saved itself.
        if (saved && saved !== "/onboarding" && /^\/onboarding(\?|$)/.test(saved) && !/[?&]project=/.test(saved)) {
          e.preventDefault();
          router.push(saved);
        }
      }}
    >
      ← Back to onboarding
    </Link>
  );
}
