import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    // Backup upload for restore can be up to 50 MB (checked again in the server action).
    serverActions: {
      bodySizeLimit: "50mb",
    },
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
