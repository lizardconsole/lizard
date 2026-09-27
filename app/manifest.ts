import type { MetadataRoute } from "next";
import { THEME_COLOR } from "@/lib/theme-color";
import { APP_NAME } from "@/lib/brand";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: APP_NAME,
    short_name: APP_NAME,
    description: "AI-native data console for your Postgres, MySQL, and MongoDB fleet",
    start_url: "/",
    display: "standalone",
    background_color: "#f1f5f9",
    theme_color: THEME_COLOR.light,
    icons: [
      { src: "/icon-128.png", sizes: "128x128", type: "image/png" },
      { src: "/icon-256.png", sizes: "256x256", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
