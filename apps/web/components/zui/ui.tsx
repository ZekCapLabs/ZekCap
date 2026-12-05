"use client";
/**
 * React versions of the final UI design primitives (zekcap-final-ui.html). Class names match
 * the design CSS in app/zekcap-ui.css, so markup here must keep the same structure.
 */
import React from "react";
import Link from "next/link";
import {
  BLOCK_ART,
  CHECK_SMALL,
  CHEVRON_DOWN,
  CHEVRON_UP,
  COINS,
  ICONS,
  MARKS,
  PASSPORT_CHIP,
  PASSPORT_SEAL,
  geoSvg,
  gemSvg,
  illustrationSvg,
  type IconName,
} from "./art";

const HTML_CACHE = new Map<string, { __html: string }>();
const MAX_HTML_CACHE = 256;

/** Reuses the same `{ __html }` identity for static SVG strings so React never rewrites DOM nodes on re-render. */
export function staticHtml(s: string): { __html: string } {
  let cached = HTML_CACHE.get(s);
  if (!cached) {
    cached = { __html: s };
    if (HTML_CACHE.size < MAX_HTML_CACHE) HTML_CACHE.set(s, cached);
  }
  return cached;
}

const html = staticHtml;

export function Icon({ name, className = "icon" }: { name: IconName; className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.65}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      dangerouslySetInnerHTML={html(ICONS[name])}
    />
  );
}

export function Logo({ href = "/" }: { href?: string }) {
  return (
    <Link className="brand" href={href} aria-label="ZekCap home">
      <img className="brand-mark" src="/zekcap-logo.svg" alt="" width={34} height={34} aria-hidden="true" />
      <span>
        zekcap<em>.</em>
      </span>
    </Link>
  );
}

export const Gem = ({ i }: { i: number }) => (
  <svg viewBox="0 0 80 64" className="gem" aria-hidden="true" dangerouslySetInnerHTML={html(gemSvg(i))} />
);

export const Mark = ({ kind }: { kind: keyof typeof MARKS | string }) => (
  <svg className="v13-mark" viewBox="0 0 140 140" aria-hidden="true" dangerouslySetInnerHTML={html(MARKS[kind] ?? MARKS.identity)} />
);

export const Illustration = ({ kind }: { kind: string }) => (
  <svg
    className="illustration"
    viewBox="0 0 240 180"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.15}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    dangerouslySetInnerHTML={html(illustrationSvg(kind))}
  />
);

export const BlockArt = () => (
  <svg className="block-art" viewBox="0 0 400 300" preserveAspectRatio="xMaxYMid slice" aria-hidden="true" dangerouslySetInnerHTML={html(BLOCK_ART)} />
);

export const SmallCheck = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true" dangerouslySetInnerHTML={html(CHECK_SMALL)} />
);

/** Page header with the four-tile geometric strip. */
export function PageHeader({
  page,
  kicker,
  title,
  desc,
  actions,
}: {
  page: string;
  kicker: string;
  title: string;
  desc: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <header className="ph">
      <div className="ph-copy">
        <span className="ph-kicker">{kicker}</span>
        <h1>
          {title}
          <em>.</em>
        </h1>
        <p>{desc}</p>
      </div>
      <div className="ph-side">
        <svg className="ph-geo" viewBox="0 0 400 100" aria-hidden="true" dangerouslySetInnerHTML={html(geoSvg(page))} />
        {actions && <div className="row wrap ph-actions">{actions}</div>}
      </div>
    </header>
  );
}

export const Bento = ({ children, className = "" }: { children: React.ReactNode; className?: string }) => (
  <div className={`bento ${className}`}>{children}</div>
);

export function Card({
  span,
  title,
  side,
  className = "",
  children,
  ...rest
}: {
  span: number;
  title?: React.ReactNode;
  side?: React.ReactNode;
  className?: string;
  children?: React.ReactNode;
} & Omit<React.HTMLAttributes<HTMLElement>, "title">) {
  return (
    <section className={`z-card c${span} ${className}`} {...rest}>
      {title && (
        <div className="z-head">
          <h2>{title}</h2>
          {side}
        </div>
      )}
      {children}
    </section>
  );
}

export function Kpi({
  span,
  label,
  value,
  desc,
  shape,
  ...rest
}: {
  span: number;
  label: string;
  value: React.ReactNode;
  desc: React.ReactNode;
  shape: "circle" | "square" | "triangle";
} & React.HTMLAttributes<HTMLElement>) {
  return (
    <section className={`z-card z-kpi c${span}`} {...rest}>
      <i className={`shape ${shape}`} aria-hidden="true" />
      <small>{label}</small>
      <strong>{value}</strong>
      <small>{desc}</small>
    </section>
  );
}

export const Tag = ({ children, tone = "" }: { children: React.ReactNode; tone?: "" | "green" | "violet" | "amber" | "red" }) => (
  <span className={`tag ${tone}`}>
    <i className="dot" />
    {children}
  </span>
);

export const Bar = ({ pct }: { pct: number }) => (
  <div className="bar">
    <i style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
  </div>
);

export function Coin({ symbol, big = false }: { symbol: string; big?: boolean }) {
  const c = COINS[symbol] ?? COINS.XLM;
  return (
    <span className={`coin ${big ? "big" : ""}`} style={{ ["--coin" as string]: c.color }}>
      {c.symbol}
    </span>
  );
}

export const Kv = ({ k, v }: { k: React.ReactNode; v: React.ReactNode }) => (
  <div className="kv">
    <span>{k}</span>
    <b>{v}</b>
  </div>
);

export const Notice = ({ children, tone = "" }: { children: React.ReactNode; tone?: "" | "warning" | "danger" | "success" }) => (
  <div className={`notice v12-note ${tone}`} role={tone === "danger" ? "alert" : undefined}>
    <Icon name="info" /> &nbsp;{children}
  </div>
);

/** Number input with the design's up/down stepper. */
export function NumberControl({
  id,
  value,
  onChange,
  step = 1,
  min = 0,
  label,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  step?: number;
  min?: number;
  label: string;
}) {
  const bump = (dir: 1 | -1) => {
    const n = Number(value || 0) + dir * step;
    onChange(String(Math.max(min, Math.round(n * 1e7) / 1e7)));
  };
  return (
    <div className="z-number-control">
      <input id={id} type="number" min={min} step="any" inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value)} />
      <div className="z-stepper">
        <button type="button" onClick={() => bump(1)} aria-label={`Increase ${label}`} aria-controls={id} title={`Increase ${label}`}>
          <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" dangerouslySetInnerHTML={html(CHEVRON_UP)} />
        </button>
        <button type="button" onClick={() => bump(-1)} aria-label={`Decrease ${label}`} aria-controls={id} title={`Decrease ${label}`}>
          <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" dangerouslySetInnerHTML={html(CHEVRON_DOWN)} />
        </button>
      </div>
    </div>
  );
}

/** The holographic credit passport card. */
export function PassportCard({ bottomLeft, bottomRight }: { bottomLeft: string; bottomRight: string }) {
  return (
    <div className="passport reflective-passport" data-reflect>
      <div className="passport-spine" aria-hidden="true" />
      <div className="passport-top">
        <span className="passport-wordmark">
          <Logo />
        </span>
        <span className="passport-edition">V3 / STELLAR</span>
      </div>
      <div className="passport-cover">
        <span className="passport-kicker">PRIVATE CREDIT PROTOCOL</span>
        <span className="passport-title">
          Credit
          <br />
          passport.
        </span>
        <svg viewBox="0 0 160 142" className="passport-seal" fill="none" aria-hidden="true" dangerouslySetInnerHTML={html(PASSPORT_SEAL)} />
        <div className="passport-chip">
          <svg viewBox="0 0 40 30" fill="none" stroke="currentColor" strokeWidth={0.8} dangerouslySetInnerHTML={html(PASSPORT_CHIP)} />
          <span>
            ZERO-KNOWLEDGE
            <br />
            CREDENTIAL
          </span>
        </div>
      </div>
      <div className="passport-bottom">
        <span>{bottomLeft}</span>
        <span>{bottomRight}</span>
      </div>
    </div>
  );
}

/** Link styled as the design's arrow link. */
export const ArrowLink = ({ href, children, className = "v13-link" }: { href: string; children: React.ReactNode; className?: string }) => (
  <Link className={className} href={href}>
    {children} <Icon name="arrow" />
  </Link>
);
