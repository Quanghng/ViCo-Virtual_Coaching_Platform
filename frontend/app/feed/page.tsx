import type { Sport } from "@/lib/api/types";
import { sportLabels } from "@/lib/sports";

import { Feed } from "./_components/Feed";

export default async function FeedPage({ searchParams }: { searchParams: Promise<{ sport?: string | string[] }> }) {
  const { sport } = await searchParams;
  const known = typeof sport === "string" && Object.hasOwn(sportLabels, sport);
  return <main className="mx-auto w-full max-w-screen-2xl px-4 py-8 sm:px-8"><Feed sport={known ? sport as Sport : undefined} /></main>;
}
