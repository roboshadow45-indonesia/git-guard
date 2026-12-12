import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: [
    "@libsql/client",
    "octokit",
    "better-auth",
    "pg",
    "postgres-js",
  ],
};

export default nextConfig;
