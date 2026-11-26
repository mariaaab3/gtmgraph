import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Hide the dev badge so demo screenshots stay clean.
  devIndicators: { appIsrStatus: false, buildActivity: false },
};

export default nextConfig;
