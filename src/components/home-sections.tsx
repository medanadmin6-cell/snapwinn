"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  BadgeCheck,
  ChevronLeft,
  ChevronRight,
  Gift,
  Layers,
  MessageCircle,
  QrCode,
  Radio,
  Shield,
  Ticket,
  TrendingUp,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { promos, quickActions } from "@/lib/data";
import type { Match } from "@/lib/types";
import { useSlip, useSupport } from "@/lib/store";
import { useMatches } from "@/lib/use-matches";
import { TeamBadge, CountryFlag } from "./brand";
import { LiveClock } from "./live-clock";
import { cn } from "@/lib/utils";

const PROMO_ICONS: Record<(typeof promos)[number]["icon"], LucideIcon> = {
  gift: Gift,
  shield: Shield,
  layers: Layers,
  "trending-up": TrendingUp,
};

const ACTION_ICONS: Record<string, LucideIcon> = {
  booking: QrCode,
  live: Radio,
  support: MessageCircle,
  verify: BadgeCheck,
  mybets: Ticket,
  wallet: Wallet,
};

/* ============================================================
   Hero carousel
   Compact navy promo band — sportsbook content-first: the banner
   should not eat the fold. Same SnapWin navy / amber as the masthead.
   ============================================================ */

export function HeroCarousel() {
  const [idx, setIdx] = useState(0);
  const [paused, setPaused] = useState(false);
  const trackRef = useRef<HTMLDivElement>(null);
  const settleRef = useRef<number | null>(null);

  useEffect(() => {
    if (paused) return;
    const t = setInterval(() => setIdx((i) => (i + 1) % promos.length), 5000);
    return () => clearInterval(t);
  }, [paused]);

  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo({ left: idx * el.clientWidth, behavior: reduce ? "auto" : "smooth" });
  }, [idx]);

  useEffect(() => {
    const onResize = () => {
      const el = trackRef.current;
      if (el) el.scrollTo({ left: idx * el.clientWidth, behavior: "auto" });
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [idx]);

  useEffect(() => () => {
    if (settleRef.current !== null) window.clearTimeout(settleRef.current);
  }, []);

  const onScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    if (settleRef.current !== null) window.clearTimeout(settleRef.current);
    settleRef.current = window.setTimeout(() => {
      settleRef.current = null;
      if (!el.clientWidth) return;
      const i = Math.round(el.scrollLeft / el.clientWidth);
      setIdx((cur) => (i === cur ? cur : i));
    }, 140);
  };

  const go = (d: number) => setIdx((i) => (i + d + promos.length) % promos.length);

  return (
    <section
      className="relative -mx-3 sm:mx-0"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      aria-roledescription="carousel"
      aria-label="Promotions"
    >
      <div
        ref={trackRef}
        onScroll={onScroll}
        className="flex overflow-x-auto no-scrollbar snap-x snap-mandatory sm:rounded-[10px]"
      >
        {promos.map((p, i) => {
          const Icon = PROMO_ICONS[p.icon] ?? Gift;
          return (
          <Link
            key={i}
            href={p.href}
            aria-label={p.title}
            className="on-dark relative shrink-0 w-full snap-start overflow-hidden masthead px-5 sm:px-7 py-5 sm:py-6"
          >
            <div className="absolute -right-8 -top-10 w-44 h-44 rounded-full bg-[var(--color-brand)]/18 blur-3xl pointer-events-none" />
            <div className="absolute -left-10 bottom-0 w-36 h-36 rounded-full bg-[var(--color-brand-2)]/10 blur-3xl pointer-events-none" />
            <span className="brand-rule absolute inset-x-0 bottom-0" />

            {p.image && (
              <Image
                src={p.image}
                alt=""
                aria-hidden
                width={320}
                height={320}
                priority={i === 0}
                className="pointer-events-none select-none absolute right-1 sm:right-5 top-1/2 -translate-y-1/2 h-[118%] w-auto max-w-[40%] object-contain drop-shadow-[0_10px_30px_rgba(0,0,0,.55)]"
              />
            )}

            <div className="relative max-w-[64%] sm:max-w-[70%]">
              <div className="inline-flex items-center gap-1.5 text-[10px] font-bold tracking-[0.14em] uppercase text-[var(--color-brand)]">
                <Icon size={13} strokeWidth={2.4} />
                {p.eyebrow}
              </div>
              <h2 className="font-display font-extrabold text-[20px] sm:text-[26px] leading-[1.12] mt-1 tracking-tight">
                {p.title}
              </h2>
              <p className="text-[12px] sm:text-[13px] text-[var(--color-ink-dim)] mt-1">{p.sub}</p>
              <span className="inline-flex items-center gap-1.5 mt-3.5 grad-brand text-[var(--color-on-brand)] font-display font-extrabold text-[12.5px] rounded-[var(--radius-ctl)] px-4 py-2">
                {p.cta} <ArrowRight size={14} />
              </span>
            </div>
          </Link>
          );
        })}
      </div>

      <button
        onClick={() => go(-1)}
        aria-label="Previous promotion"
        className="hidden sm:grid place-items-center absolute left-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-black/45 border border-white/15 text-white/85 hover:text-white hover:border-[var(--color-brand)]/70"
      >
        <ChevronLeft size={17} />
      </button>
      <button
        onClick={() => go(1)}
        aria-label="Next promotion"
        className="hidden sm:grid place-items-center absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-black/45 border border-white/15 text-white/85 hover:text-white hover:border-[var(--color-brand)]/70"
      >
        <ChevronRight size={17} />
      </button>

      <div className="absolute bottom-2.5 left-5 sm:left-7 flex items-center gap-1.5">
        {promos.map((_, i) => (
          <button
            key={i}
            onClick={() => setIdx(i)}
            aria-label={`Go to promotion ${i + 1}`}
            aria-current={i === idx ? true : undefined}
            className={cn(
              "h-1.5 rounded-full transition-all",
              i === idx ? "w-5 bg-[var(--color-brand)]" : "w-1.5 bg-white/30 hover:bg-white/50",
            )}
          />
        ))}
      </div>
    </section>
  );
}

/* ============================================================
   Quick actions — story-style icon rail (betCollab / sportsbook
   stories), one thumb-scroll instead of a 3×2 tile grid.
   ============================================================ */

export function QuickActions() {
  const { live } = useMatches();
  const openSupport = useSupport((s) => s.setOpen);

  return (
    <nav aria-label="Quick actions" className="mt-3 -mx-3 sm:mx-0">
      <div className="flex gap-3 overflow-x-auto no-scrollbar px-3 sm:px-0 py-1">
        {quickActions.map((a) => {
          const ActionIcon = ACTION_ICONS[a.id] ?? QrCode;
          const inner = (
            <>
              <span className="relative grid place-items-center w-[58px] h-[58px] rounded-full p-[2px] bg-gradient-to-br from-[var(--color-brand)] to-[var(--color-brand-2)]">
                <span className="grid place-items-center w-full h-full rounded-full bg-[var(--color-surface)] text-[var(--color-navy)]">
                  <ActionIcon size={22} strokeWidth={1.85} />
                </span>
                {a.live && live.length > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 num text-[9px] font-bold grad-brand text-[var(--color-on-brand)] rounded-full min-w-[16px] h-4 grid place-items-center px-1 border border-[var(--color-surface)]">
                    {live.length}
                  </span>
                )}
              </span>
              <span className="text-[11px] font-semibold text-[var(--color-ink-dim)] group-hover:text-[var(--color-ink)] transition-colors">
                {a.label}
              </span>
            </>
          );

          const cls =
            "group shrink-0 flex flex-col items-center gap-1.5 w-[72px] pt-0.5";

          return a.action === "support" ? (
            <button key={a.id} onClick={() => openSupport(true)} className={cls}>
              {inner}
            </button>
          ) : (
            <Link key={a.id} href={a.href} className={cls}>
              {inner}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}

export interface LeagueChip {
  name: string;
  flag?: string;
  flagUrl?: string;
  count: number;
}

/* ============================================================
   Popular leagues — sticky filter chips, not just decoration.
   ============================================================ */

export function PopularLeagues({
  leagues,
  selected,
  onSelect,
}: {
  leagues: LeagueChip[];
  selected: string | null;
  onSelect: (name: string | null) => void;
}) {
  if (leagues.length === 0) return null;
  return (
    <div className="mt-4">
      <div className="flex items-center gap-2.5 mb-2">
        <span className="title-bar" />
        <h2 className="font-display font-extrabold text-[13px] tracking-tight">Leagues</h2>
      </div>
      <div className="flex gap-2 overflow-x-auto no-scrollbar">
        <button
          type="button"
          data-active={selected === null}
          onClick={() => onSelect(null)}
          className="chip shrink-0 inline-flex items-center px-3 py-1.5"
        >
          All
        </button>
        {leagues.map((c) => (
          <button
            key={c.name}
            type="button"
            data-active={selected === c.name}
            onClick={() => onSelect(selected === c.name ? null : c.name)}
            className="chip shrink-0 inline-flex items-center px-3 py-1.5"
          >
            <CountryFlag url={c.flagUrl} emoji={c.flag ?? ""} className="mr-1 text-[12px]" />
            {c.name}
            <span className="num ml-1.5 text-[10px] opacity-70">{c.count}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function MiniOdds({ m }: { m: Match }) {
  const toggle = useSlip((s) => s.toggle);
  const sels = useSlip((s) => s.selections);
  const picks = [
    { label: "1", name: m.home, odds: m.markets[0]?.odds },
    { label: "X", name: "Draw", odds: m.markets[1]?.odds },
    { label: "2", name: m.away, odds: m.markets[2]?.odds },
  ];
  return (
    <div className="grid grid-cols-3 gap-1 mt-2">
      {picks.map((p) => {
        if (p.odds == null) return null;
        const id = `${m.id}-1x2-${p.label}`;
        const active = sels.some((x) => x.id === id);
        return (
          <button
            key={p.label}
            type="button"
            data-active={active}
            disabled={m.locked}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              if (m.locked) return;
              toggle({
                id,
                matchId: m.id,
                match: `${m.home} v ${m.away}`,
                league: m.league,
                country: m.country,
                market: "Match Result",
                pick: p.name,
                odds: p.odds,
              });
            }}
            className="odds-btn num h-8 text-[12px] disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {p.odds.toFixed(2)}
          </button>
        );
      })}
    </div>
  );
}

/* ============================================================
   Live-now rail — Parimatch-style in-play moments: score + 1X2
   on each card so a bet can land without opening the match.
   ============================================================ */

export function LiveNowRail({ matches }: { matches: Match[] }) {
  if (matches.length === 0) return null;
  return (
    <div className="mt-4">
      <div className="flex items-center gap-2.5 mb-2">
        <span className="title-bar" style={{ background: "linear-gradient(180deg,#d10011,#b45309)" }} />
        <h2 className="font-display font-extrabold text-[13px] tracking-tight">Live now</h2>
        <span className="num text-[10px] font-bold text-[var(--color-rose)]">{matches.length}</span>
        <Link href="/live" className="ml-auto text-[11.5px] font-semibold text-[var(--color-brand-ink)] hover:underline">
          All live →
        </Link>
      </div>
      <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
        {matches.slice(0, 8).map((m) => (
          <div key={m.id} className="shrink-0 w-[228px] card p-3">
            <Link href={`/match/${m.id}`} className="block">
              <div className="flex items-center gap-1.5 mb-2">
                <span className="live-dot" />
                <LiveClock
                  startTimeISO={m.startTimeISO}
                  sport={m.sport}
                  fallbackMinute={m.minute}
                  className="num text-[10px] font-bold text-[var(--color-rose)]"
                />
                <CountryFlag url={m.leagueFlagUrl} emoji={m.leagueFlag} className="ml-auto text-[11px]" />
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 min-w-0">
                  <TeamBadge short={m.homeShort} color={m.homeColor} size={16} logo={m.homeLogo} />
                  <span className="text-[12px] font-semibold truncate">{m.home}</span>
                </span>
                <span className="num text-[13px] font-extrabold text-[var(--color-brand-ink)]">{m.scoreHome ?? 0}</span>
              </div>
              <div className="flex items-center justify-between gap-2 mt-1">
                <span className="flex items-center gap-1.5 min-w-0">
                  <TeamBadge short={m.awayShort} color={m.awayColor} size={16} logo={m.awayLogo} />
                  <span className="text-[12px] font-semibold truncate">{m.away}</span>
                </span>
                <span className="num text-[13px] font-extrabold text-[var(--color-brand-ink)]">{m.scoreAway ?? 0}</span>
              </div>
            </Link>
            <MiniOdds m={m} />
          </div>
        ))}
      </div>
    </div>
  );
}

/* ============================================================
   Featured match — navy stadium card, amber CTA / selected odds.
   ============================================================ */

export function FeaturedMatch({ m }: { m: Match }) {
  const toggle = useSlip((s) => s.toggle);
  const sels = useSlip((s) => s.selections);
  const picks = [
    { label: "1", name: m.home, odds: m.markets[0].odds },
    { label: "X", name: "Draw", odds: m.markets[1].odds },
    { label: "2", name: m.away, odds: m.markets[2].odds },
  ];
  return (
    <div className="relative overflow-hidden mt-4 rounded-[var(--radius-card)] masthead on-dark">
      <div className="relative p-5 sm:p-6">
        <div className="absolute inset-0 opacity-50 pointer-events-none">
          <div className="absolute top-0 left-1/4 w-40 h-40 rounded-full bg-[var(--color-brand)]/20 blur-3xl animate-[orb_14s_ease-in-out_infinite]" />
          <div className="absolute bottom-0 right-1/4 w-40 h-40 rounded-full bg-[var(--color-brand-2)]/12 blur-3xl animate-[orb_18s_ease-in-out_infinite]" />
        </div>
        <span className="brand-rule absolute inset-x-0 top-0" />

        <div className="relative">
          <div className="flex items-center gap-2 mb-5">
            <span className="chip px-2.5 py-1 grad-brand text-[var(--color-on-brand)] font-bold border-transparent">
              FEATURED
            </span>
            {m.live && (
              <span className="flex items-center gap-1.5 chip px-2.5 py-1 bg-[var(--color-rose)]/18 border-[var(--color-rose)]/40 text-[var(--color-rose)]">
                <span className="live-dot" /> LIVE{" "}
                <LiveClock startTimeISO={m.startTimeISO} sport={m.sport} fallbackMinute={m.minute} />
              </span>
            )}
            {!m.live && m.locked && (
              <span className="chip px-2.5 py-1 uppercase text-[10px] font-bold tracking-wide">
                {m.lockLabel ?? "Locked"}
              </span>
            )}
            <span className="flex items-center gap-1.5 text-[11.5px] text-[var(--color-ink-dim)] ml-auto">
              <CountryFlag url={m.leagueFlagUrl} emoji={m.leagueFlag} /> {m.league}
            </span>
          </div>

          <div className="flex items-center justify-between gap-4">
            <Link href={`/match/${m.id}`} className="flex flex-col items-center gap-2 flex-1 group">
              <TeamBadge short={m.homeShort} color={m.homeColor} size={56} logo={m.homeLogo} />
              <span className="font-display font-bold text-[15px] text-center group-hover:text-[var(--color-brand)] transition">
                {m.home}
              </span>
            </Link>

            <div className="flex flex-col items-center px-2">
              {m.live ? (
                <>
                  <div className="num text-[34px] font-extrabold leading-none tracking-tight">
                    {m.scoreHome ?? 0}
                    <span className="text-[var(--color-ink-faint)] mx-1.5">:</span>
                    {m.scoreAway ?? 0}
                  </div>
                  <LiveClock
                    startTimeISO={m.startTimeISO}
                    sport={m.sport}
                    fallbackMinute={m.minute}
                    className="num text-[10px] text-[var(--color-rose)] font-bold mt-1.5"
                  />
                </>
              ) : (
                <>
                  <div className="font-display text-[22px] font-bold text-[var(--color-ink-dim)]">VS</div>
                  <span className="num text-[10px] text-[var(--color-brand)] font-semibold mt-1.5">{m.kickoff}</span>
                </>
              )}
            </div>

            <Link href={`/match/${m.id}`} className="flex flex-col items-center gap-2 flex-1 group">
              <TeamBadge short={m.awayShort} color={m.awayColor} size={56} logo={m.awayLogo} />
              <span className="font-display font-bold text-[15px] text-center group-hover:text-[var(--color-brand)] transition">
                {m.away}
              </span>
            </Link>
          </div>

          <div className="grid grid-cols-3 gap-2.5 mt-6">
            {picks.map((p) => {
              const id = `${m.id}-1x2-${p.label}`;
              const active = sels.some((x) => x.id === id);
              return (
                <button
                  key={p.label}
                  data-active={active}
                  disabled={m.locked}
                  onClick={() => {
                    if (m.locked) return;
                    toggle({
                      id,
                      matchId: m.id,
                      match: `${m.home} v ${m.away}`,
                      league: m.league,
                      country: m.country,
                      market: "Match Result",
                      pick: p.name,
                      odds: p.odds,
                    });
                  }}
                  className="odds-btn group/o flex items-center justify-between px-4 py-3 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <span className="text-[12px] font-medium text-[var(--color-ink-dim)] group-data-[active=true]/o:text-[var(--color-on-brand)]/70 truncate">
                    {p.name}
                  </span>
                  <span className="num text-[15px] font-bold">{p.odds.toFixed(2)}</span>
                </button>
              );
            })}
          </div>

          <Link
            href={`/match/${m.id}`}
            className="flex items-center justify-center gap-1.5 mt-4 text-[12px] font-semibold text-[var(--color-brand)] hover:underline"
          >
            View all {m.marketCount} markets <ArrowRight size={13} />
          </Link>
        </div>
      </div>
    </div>
  );
}

const FEEDS = [
  { id: "today", label: "Today" },
  { id: "tomorrow", label: "Tomorrow" },
  { id: "week", label: "This week" },
] as const;

export type HomeFeedId = (typeof FEEDS)[number]["id"];

export function HomeFeedTabs({
  active,
  onChange,
  counts,
}: {
  active: HomeFeedId;
  onChange: (id: HomeFeedId) => void;
  counts: Record<HomeFeedId, number>;
}) {
  return (
    <div className="mt-5 flex items-center gap-1 border-b border-[var(--color-line)]">
      {FEEDS.map((f) => {
        const on = active === f.id;
        return (
          <button
            key={f.id}
            type="button"
            aria-current={on ? "page" : undefined}
            onClick={() => onChange(f.id)}
            className={cn(
              "relative shrink-0 px-3.5 py-2.5 text-[13px] font-semibold transition-colors",
              on ? "text-[var(--color-ink)]" : "text-[var(--color-ink-dim)] hover:text-[var(--color-ink)]",
            )}
          >
            {f.label}
            <span className="num ml-1.5 text-[10px] text-[var(--color-ink-faint)]">{counts[f.id]}</span>
            {on && <span className="absolute inset-x-2 bottom-0 h-[2.5px] rounded-t-sm grad-brand" />}
          </button>
        );
      })}
    </div>
  );
}
