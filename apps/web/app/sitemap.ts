import type { MetadataRoute } from "next";
import { getSiteUrl } from "../lib/site";

const LAST_MODIFIED = new Date("2026-12-03T14:00:00.000Z");

export default function sitemap(): MetadataRoute.Sitemap {
  const base = getSiteUrl();
  const entries: Array<{
    path: string;
    changeFrequency: MetadataRoute.Sitemap[number]["changeFrequency"];
    priority: number;
  }> = [
    { path: "/", changeFrequency: "daily", priority: 1.0 },
    { path: "/how-it-works", changeFrequency: "weekly", priority: 0.9 },
    { path: "/roadmap", changeFrequency: "weekly", priority: 0.9 },
    { path: "/waitlist", changeFrequency: "weekly", priority: 0.85 },
    { path: "/dashboard", changeFrequency: "daily", priority: 0.9 },
    { path: "/dashboard/borrow", changeFrequency: "daily", priority: 0.9 },
    { path: "/vaults", changeFrequency: "hourly", priority: 0.9 },
    { path: "/vaults/tusdc", changeFrequency: "hourly", priority: 0.85 },
    { path: "/vaults/teurc", changeFrequency: "hourly", priority: 0.85 },
    { path: "/vaults/tusdt0", changeFrequency: "hourly", priority: 0.85 },
    { path: "/vaults/teth", changeFrequency: "hourly", priority: 0.85 },
    { path: "/onboarding", changeFrequency: "weekly", priority: 0.8 },
    { path: "/profile", changeFrequency: "weekly", priority: 0.8 },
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
