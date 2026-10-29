import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  poweredByHeader: false,
  // A stray lockfile higher up the disk otherwise makes Turbopack guess the
  // wrong project root.
  turbopack: { root: __dirname },
  // Activity and Accounts became one Deals screen. Old links keep working;
  // their query (a deal, an owner, saved filters, view=reconnect) passes through.
  async redirects() {
    return [
      { source: "/accounts", destination: "/deals?view=all", permanent: false },
      { source: "/activity", destination: "/deals", permanent: false },
      // Delivery became Onboarding, and Company became Home at /. Old links keep working.
      { source: "/delivery", destination: "/onboarding", permanent: false },
      { source: "/company", destination: "/", permanent: false },
    ];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          // Internal tool: don't allow it to be framed, sniffed or indexed.
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
    ];
  },
};

export default nextConfig;
