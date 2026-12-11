import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The worker (src/worker) runs as a separate process; Next.js only serves
  // the dashboard and the Meta webhook.
  serverExternalPackages: ["bullmq", "ioredis"],
};

export default nextConfig;
