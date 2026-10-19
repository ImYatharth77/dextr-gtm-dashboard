import { Suspense } from "react";
import { ChatWidget } from "@/components/chat/chat-widget";
import { TopNav } from "@/components/top-nav";

export default function DashboardLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <>
      <TopNav />
      <div className="page">
        <main className="section" style={{ gap: 24 }}>
          {children}
        </main>
      </div>
      <Suspense fallback={null}>
        <ChatWidget />
      </Suspense>
    </>
  );
}
