import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  reactStrictMode: true,
  serverExternalPackages: ["@node-rs/argon2", "nodemailer"],
  async redirects() {
    return [
      {
        source: "/terms",
        destination: "/legal/terms",
        permanent: true,
      },
      {
        source: "/privacy",
        destination: "/legal/privacy",
        permanent: true,
      },
      {
        source: "/acceptable-use",
        destination: "/legal/acceptable-use",
        permanent: true,
      },
      {
        source: "/aup",
        destination: "/legal/acceptable-use",
        permanent: true,
      },
      {
        source: "/dpa",
        destination: "/legal/dpa",
        permanent: true,
      },
      {
        source: "/refunds",
        destination: "/legal/refunds",
        permanent: true,
      },
    ];
  },
  async rewrites() {
    return [
      {
        source: "/.well-known/receipt-keys",
        destination: "/api/well-known/receipt-keys",
      },
      {
        source: "/.well-known/security.txt",
        destination: "/api/well-known/security-txt",
      },
    ];
  },
};

export default nextConfig;
