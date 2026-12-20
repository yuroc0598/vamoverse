import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Vamoverse",
    short_name: "Vamoverse",
    description: "Tennis lessons, camps, tournaments and paid hitting partners.",
    start_url: "/",
    display: "standalone",
    background_color: "#124B3D",
    theme_color: "#124B3D",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
