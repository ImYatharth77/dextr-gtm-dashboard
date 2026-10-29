import { GtmTabs } from "./gtm-tabs";

// GTM: the overview, Deals and Pipeline share one tab in the top bar and these tabs.
export default function GtmLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <>
      <GtmTabs />
      {children}
    </>
  );
}
