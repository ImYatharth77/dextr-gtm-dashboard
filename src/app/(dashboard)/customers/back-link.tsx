"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";

/** Where the Customer Success screen remembers its view and filters, for the way back from a customer. */
export const LIST_KEY = "customers:list";

/** "← Back to Customer Success": back to the view and filters you were on, or the list. */
export function BackLink() {
  const router = useRouter();
  return (
    <Link
      href="/customers"
      className="back-link"
      onClick={(e) => {
        let saved: string | null = null;
        try {
          saved = sessionStorage.getItem(LIST_KEY);
        } catch {
          // Storage blocked: plain /customers.
        }
        // Only ever a /customers list address this tab saved itself.
        if (saved && saved !== "/customers" && /^\/customers(\?|$)/.test(saved) && !/[?&]customer=/.test(saved)) {
          e.preventDefault();
          router.push(saved);
        }
      }}
    >
      ← Back to Customer Success
    </Link>
  );
}
