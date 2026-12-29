import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The Docker image runs .next/standalone, so it needs no npm install or prune.
  output: "standalone",
};

export default nextConfig;
