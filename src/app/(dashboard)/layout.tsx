import { Suspense } from "react";
import { ChatWidget } from "@/components/chat/chat-widget";
import { TopNav } from "@/components/top-nav";
import { mySections } from "@/lib/auth";

// Chat answers only from the sections you see, so no sections means no chat.
async function Chat() {
  const sections = await mySections();
  return sections.length ? <ChatWidget sections={sections} /> : null;
}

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
        <Chat />
      </Suspense>
    </>
  );
}
