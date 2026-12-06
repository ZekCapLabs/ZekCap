"use client";

import React from "react";
import { usePathname } from "next/navigation";
import { GuidedTour } from "./GuidedTour";
import { SmoothScroll } from "./motion/SmoothScroll";
import { BetaBanner, Shell } from "./zui/Shell";
import { WalletPicker } from "./zui/WalletPicker";

const MARKETING_PATHS = new Set(["/", "/how-it-works", "/roadmap", "/waitlist"]);

/**
 * Page frame of the final UI design: public marketing pages stand alone with inertia scrolling,
 * every workspace route gets the sidebar shell and the onboarding guide.
 */
export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  if (MARKETING_PATHS.has(pathname)) {
    return (
      <>
        <BetaBanner />
        {children}
        <SmoothScroll />
        <WalletPicker />
      </>
    );
  }
  return (
    <>
      <BetaBanner />
      <Shell>{children}</Shell>
      <GuidedTour />
      <WalletPicker />
    </>
  );
}
