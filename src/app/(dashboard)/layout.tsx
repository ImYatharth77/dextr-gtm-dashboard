import { TopNav } from "@/components/top-nav";

export default function DashboardLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <div className="page">
      <TopNav />
      <main className="section" style={{ gap: 36 }}>
        {children}
      </main>
    </div>
  );
}
