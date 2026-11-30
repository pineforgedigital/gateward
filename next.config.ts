import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  reactStrictMode: true,
  serverExternalPackages: ["@node-rs/argon2", "nodemailer"],
  async rewrites() {
    return [
      {
        source: "/.well-known/receipt-keys",
        destination: "/api/well-known/receipt-keys",
      },
    ];
  },
};

export default nextConfig;
