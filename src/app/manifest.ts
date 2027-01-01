import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Gateward",
    short_name: "Gateward",
    description:
      "Zero-knowledge, browser-encrypted file transfers, client File Requests, and temporary Client Rooms.",
    start_url: "/",
    display: "standalone",
    background_color: "#F7F9FC",
    theme_color: "#4F46E5",
    icons: [
      {
        src: "/icon.svg",
        sizes: "any",
        type: "image/svg+xml",
      },
    ],
  };
}
