"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";

/** Where the deal list remembers its view and filters, for the way back from a deal. */
export const LIST_KEY = "deals:list";

/** "← Back to deals": back to the view and filters you were on, or Needs attention. */
export function BackLink() {
  const router = useRouter();
  return (
    <Link
      href="/deals"
      className="back-link"
      onClick={(e) => {
        let saved: string | null = null;
        try {
          saved = sessionStorage.getItem(LIST_KEY);
        } catch {
          // Storage blocked: plain /deals.
        }
        // Only ever a /deals list address this tab saved itself.
        if (saved && saved !== "/deals" && /^\/deals(\?|$)/.test(saved) && !/[?&]deal=/.test(saved)) {
          e.preventDefault();
          router.push(saved);
        }
      }}
    >
      ← Back to deals
    </Link>
  );
}
