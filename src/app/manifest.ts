import type { MetadataRoute } from "next";

/** Lets people add Skedix to their phone's home screen and open it like an app. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Skedix Agent",
    short_name: "Skedix",
    description: "كومنتات ورسايل فيسبوك وإنستجرام في مكان واحد",
    start_url: "/inbox",
    display: "standalone",
    dir: "rtl",
    lang: "ar",
    background_color: "#f1f3ef",
    theme_color: "#1f5f4a",
    icons: [
      { src: "/icon", sizes: "512x512", type: "image/png" },
      { src: "/apple-icon", sizes: "180x180", type: "image/png" },
    ],
  };
}
