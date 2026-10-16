import type { Metadata } from "next";
import { Geist, Host_Grotesk } from "next/font/google";
import "./globals.css";

// The same two typefaces as dextr.ai: Host Grotesk for headings and big
// numbers, Geist for everything else.
const geist = Geist({
  variable: "--font-body",
  subsets: ["latin"],
});

const hostGrotesk = Host_Grotesk({
  variable: "--font-display",
  subsets: ["latin"],
  weight: ["400", "500", "600"],
});

export const metadata: Metadata = {
  title: { default: "Dextr GTM", template: "%s, Dextr GTM" },
  description: "Dextr sales dashboard",
  // Internal tool: keep it out of search engines.
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${geist.variable} ${hostGrotesk.variable}`}>
      <body>{children}</body>
    </html>
  );
}
