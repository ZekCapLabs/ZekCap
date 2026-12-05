"use client";

import React from "react";
import { usePathname } from "next/navigation";
import { GuidedTour } from "./GuidedTour";
import { SmoothScroll } from "./motion/SmoothScroll";
import { BetaBanner, Shell } from "./zui/Shell";

/**
 * Page frame of the final UI design: the landing page stands alone with inertia scrolling,
 * every other route gets the workspace shell and the onboarding guide.
 */
export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  if (pathname === "/") {
    return (
      <>
        <BetaBanner />
        {children}
        <SmoothScroll />
      </>
    );
  }
  return (
    <>
      <BetaBanner />
      <Shell>{children}</Shell>
      <GuidedTour />
    </>
  );
}
