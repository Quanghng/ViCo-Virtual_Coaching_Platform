import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The Docker image runs .next/standalone, so it needs no npm install or prune.
  output: "standalone",
  // Dev only: lets phones on the LAN load the dev server (next dev -H 0.0.0.0).
  allowedDevOrigins: ["192.168.1.101"],
};

export default nextConfig;
