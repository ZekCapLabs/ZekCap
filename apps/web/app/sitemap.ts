import type { MetadataRoute } from "next";
import { getSiteUrl } from "../lib/site";

const LAST_MODIFIED = new Date("2026-12-02T08:35:00.000Z");

export default function sitemap(): MetadataRoute.Sitemap {
  const base = getSiteUrl();
  const entries: Array<{
    path: string;
    changeFrequency: MetadataRoute.Sitemap[number]["changeFrequency"];
    priority: number;
  }> = [
    { path: "/", changeFrequency: "daily", priority: 1.0 },
    { path: "/markets", changeFrequency: "hourly", priority: 0.9 },
    { path: "/markets/A", changeFrequency: "hourly", priority: 0.85 },
    { path: "/markets/B", changeFrequency: "hourly", priority: 0.85 },
    { path: "/borrow", changeFrequency: "daily", priority: 0.9 },
    { path: "/passport", changeFrequency: "daily", priority: 0.9 },
    { path: "/proof", changeFrequency: "weekly", priority: 0.8 },
    { path: "/security-lab", changeFrequency: "weekly", priority: 0.8 },
    { path: "/protocol", changeFrequency: "weekly", priority: 0.8 },
    { path: "/portfolio", changeFrequency: "daily", priority: 0.7 },
  ];

  return entries.map((e) => ({
    url: `${base}${e.path === "/" ? "" : e.path}`,
    lastModified: LAST_MODIFIED,
    changeFrequency: e.changeFrequency,
    priority: e.priority,
  }));
}
