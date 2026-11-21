"use client";

import { useMemo, useState } from "react";
import { AppShell } from "@/components/app-shell";
import { FixtureList } from "@/components/match-card";
import {
  HeroCarousel,
  QuickActions,
  PopularLeagues,
  LiveNowRail,
  FeaturedMatch,
  HomeFeedTabs,
  type HomeFeedId,
  type LeagueChip,
} from "@/components/home-sections";
import { WinnersTicker } from "@/components/winners-ticker";
import { useMatches } from "@/lib/use-matches";

export default function Home() {
  const { live, today, tomorrow, week, loading } = useMatches();
  const featured = live[0] ?? today[0] ?? week[0];
  const [feed, setFeed] = useState<HomeFeedId | null>(null);
  const [league, setLeague] = useState<string | null>(null);
  const activeFeed: HomeFeedId =
    feed ?? (today.length > 0 ? "today" : tomorrow.length > 0 ? "tomorrow" : "week");

  const leagues = useMemo<LeagueChip[]>(() => {
    const by = new Map<string, LeagueChip>();
    for (const m of [...live, ...today, ...tomorrow, ...week]) {
      const cur = by.get(m.league);
      if (cur) cur.count += 1;
      else by.set(m.league, { name: m.league, flag: m.leagueFlag, flagUrl: m.leagueFlagUrl, count: 1 });
    }
    return [...by.values()].sort((a, b) => b.count - a.count);
  }, [live, today, tomorrow, week]);

  const pool = activeFeed === "today" ? today : activeFeed === "tomorrow" ? tomorrow : week;
  const filtered = league ? pool.filter((m) => m.league === league) : pool;
  const empty =
    activeFeed === "today"
      ? "No more matches today."
      : activeFeed === "tomorrow"
        ? "No fixtures listed for tomorrow yet."
        : "No upcoming fixtures this week yet.";

  return (
    <AppShell>
      {/* Content-first sportsbook home: compact promo, then live lines,
          then the odds table. Palette stays navy / amber / light. */}
      <HeroCarousel />
      <QuickActions />
      <WinnersTicker />
      <LiveNowRail matches={live} />
      {featured && <FeaturedMatch m={featured} />}
      <PopularLeagues leagues={leagues} selected={league} onSelect={setLeague} />

      {loading ? (
        <p className="text-[13px] text-[var(--color-ink-faint)] py-8 text-center">Loading matches…</p>
      ) : (
        <>
          <HomeFeedTabs
            active={activeFeed}
            onChange={setFeed}
            counts={{ today: today.length, tomorrow: tomorrow.length, week: week.length }}
          />
          <div className="mt-3">
            <FixtureList matches={filtered} empty={empty} />
          </div>
        </>
      )}
    </AppShell>
  );
}
