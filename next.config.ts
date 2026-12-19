import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // The client access guide is a static page we send to new clients so they can approve
  // our Seller Central access links. /access is public (src/lib/public-paths.ts); the file
  // itself is not, so only this one clean URL serves it.
  rewrites() {
    return [{ source: "/access", destination: "/client-access.html" }];
  },
};

export default nextConfig;
