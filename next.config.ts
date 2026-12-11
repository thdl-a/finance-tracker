import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  experimental: {
    serverActions: {
      // CSV imports send the file text to a server action; the import service enforces its own 5 MB cap.
      bodySizeLimit: "8mb",
      // Home server: the names the app is opened at (ALLOWED_HOSTS in .env.local, e.g. the Tailscale
      // address). Lets forms work behind Tailscale Serve whatever Host header it forwards; the proxy
      // refuses every other host anyway.
      allowedOrigins: (process.env.ALLOWED_HOSTS ?? "").split(",").map((h) => h.trim()).filter(Boolean),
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
