import type { Metadata } from "next";
import { Suspense } from "react";
import { ConfirmForm } from "./form";

export const metadata: Metadata = { title: "Continue" };

export default function ConfirmPage() {
  return (
    <Suspense>
      <ConfirmForm />
    </Suspense>
  );
}
