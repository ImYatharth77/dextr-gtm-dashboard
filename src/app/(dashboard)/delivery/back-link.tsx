"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";

/** Where the Delivery screen remembers its view and filters, for the way back from a project. */
export const LIST_KEY = "delivery:list";

/** "← Back to delivery": back to the view and filters you were on, or the board. */
export function BackLink() {
  const router = useRouter();
  return (
    <Link
      href="/delivery"
      className="back-link"
      onClick={(e) => {
        let saved: string | null = null;
        try {
          saved = sessionStorage.getItem(LIST_KEY);
        } catch {
          // Storage blocked: plain /delivery.
        }
        // Only ever a /delivery list address this tab saved itself.
        if (saved && saved !== "/delivery" && /^\/delivery(\?|$)/.test(saved) && !/[?&]project=/.test(saved)) {
          e.preventDefault();
          router.push(saved);
        }
      }}
    >
      ← Back to delivery
    </Link>
  );
}
