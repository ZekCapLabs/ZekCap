"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { getAppHref } from "@/lib/site";
import { scrollToY } from "../motion/SmoothScroll";
import { ThemeButton } from "./Shell";
import { Icon, Logo } from "./ui";

export function SmartAppLink({
  href,
  className,
  children,
}: {
  href: string;
  className?: string;
  children: React.ReactNode;
}) {
  const target = getAppHref(href);
  if (target.startsWith("http://") || target.startsWith("https://")) {
    return (
      <a className={className} href={target}>
        {children}
      </a>
    );
  }
  return (
    <Link className={className} href={target}>
      {children}
    </Link>
  );
}

export function SiteHeader() {
  const pathname = usePathname();
  return (
    <header className="landingnav">
      <Logo href="/" />
      <nav aria-label="Landing navigation">
        <Link href="/how-it-works" aria-current={pathname === "/how-it-works" ? "page" : undefined}>
          How it works
        </Link>
        <Link href="/roadmap" aria-current={pathname === "/roadmap" ? "page" : undefined}>
          Roadmap
        </Link>
        <Link href="/#markets-section">Markets</Link>
        <Link href="/protocol">Protocol</Link>
      </nav>
      <div className="v11-header-actions">
        <Link href="/waitlist" className="wl-trigger" aria-label="Join waitlist" aria-current={pathname === "/waitlist" ? "page" : undefined}>
          <i aria-hidden="true" />
          <span>
            <b className="wl-join">Join </b>waitlist
          </span>
        </Link>
        <ThemeButton />
        <SmartAppLink href="/dashboard" className="primary">
          Launch app <Icon name="arrow" />
        </SmartAppLink>
      </div>
    </header>
  );
}

export function SiteFooter() {
  return (
    <>
      <aside className="disclosure">
        <span className="live">
          <i aria-hidden="true" />
          Stellar Testnet
        </span>
        <p>
          Mechanism walkthroughs, tier examples and collateral simulations on this site are illustrative, while market liquidity
          figures reflect live Stellar Testnet vault state when reachable. ZekCap runs on Stellar Testnet with project-issued
          test assets and is unaudited.
        </p>
      </aside>
      <footer className="motion-footer ft">
        <div className="ft-inner">
          <div className="footer-top ft-grid">
            <div className="ft-brand">
              <Logo href="/" />
              <p>Credit by reputation. Privacy by design. An experimental lending protocol on Stellar.</p>
              <span className="ft-pill">
                <i aria-hidden="true" />
                Stellar Testnet · Beta
              </span>
            </div>
            <nav aria-label="Explore links">
              <strong>Explore</strong>
              <Link href="/how-it-works">How it works</Link>
              <Link href="/roadmap">Roadmap</Link>
              <Link href="/waitlist">Join waitlist</Link>
              <SmartAppLink href="/dashboard">Launch app</SmartAppLink>
            </nav>
            <nav aria-label="Protocol links">
              <strong>Protocol</strong>
              <Link href="/protocol">Contracts</Link>
              <Link href="/security-lab">Security lab</Link>
              <SmartAppLink href="/proof">Proof workbench</SmartAppLink>
            </nav>
            <nav aria-label="Resources">
              <strong>Resources</strong>
              <a href="https://github.com/integral-830/ZekCap" target="_blank" rel="noopener noreferrer">
                GitHub ↗
              </a>
              <Link href="/#faq">FAQ</Link>
            </nav>
          </div>
          <div className="ft-bottom">
            <span>Stellar Testnet · No real funds · Unaudited · Experimental</span>
            <button type="button" className="small" onClick={() => scrollToY(0)}>
              Back to top ↑
            </button>
          </div>
        </div>
      </footer>
    </>
  );
}
