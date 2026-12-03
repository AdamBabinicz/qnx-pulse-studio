import type { MetadataRoute } from "next";

const SITE_URL = "https://qnxpulse.vercel.app";

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    {
      url: SITE_URL,
      lastModified: "2026-12-03",
      changeFrequency: "weekly",
      priority: 1,
    },
  ];
}