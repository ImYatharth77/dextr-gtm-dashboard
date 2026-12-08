import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  poweredByHeader: false,
  // A stray lockfile higher up the disk otherwise makes Turbopack guess the
  // wrong project root.
  turbopack: { root: __dirname },
  // Accounts became part of the Deals screen; old links keep working. (/activity
  // used to redirect to Deals too; it is now GTM's Activity tab, where an old
  // ?deal= link shows that deal's activity.)
  async redirects() {
    return [
      { source: "/accounts", destination: "/deals?view=all", permanent: false },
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
