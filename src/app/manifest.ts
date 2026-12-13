import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Gang Clash",
    short_name: "Gang Clash",
    description: "A private village & raid game for six friends.",
    start_url: "/map",
    display: "standalone",
    orientation: "landscape",
    background_color: "#3b9ad9",
    theme_color: "#3b9ad9",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml" },
    ],
  };
}
