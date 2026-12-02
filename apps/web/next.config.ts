import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: ["@vectorai/contracts"],
};

export default nextConfig;
