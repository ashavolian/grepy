import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  // Disable built-in gzip compression so SSE streams flush immediately.
  // Without this, the zlib encoder buffers ~16 KB before flushing, which
  // causes all streaming events to arrive in a single burst at the end.
  compress: false,
  serverExternalPackages: ["ws", "@ngrok/ngrok", "node-pty"],
  webpack: (config, { isServer }) => {
    if (!isServer) {
      config.resolve.fallback = {
        ...config.resolve.fallback,
        fs: false,
        net: false,
        tls: false,
        child_process: false,
      };
    }
    return config;
  },
};

export default nextConfig;
