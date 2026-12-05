"use client";

import React, { useEffect, useRef } from "react";
import { installLandingMotion } from "./landing-motion";
import { SiteFooter, SiteHeader } from "./SiteChrome";

export function StoryPage({ storyHtml, children }: { storyHtml: string; children?: React.ReactNode }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const htmlRef = useRef({ __html: storyHtml });

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const cleanup = installLandingMotion(root, { onActive: () => {} });
    return () => {
      cleanup();
    };
  }, []);

  return (
    <>
      <div id="reading-progress" aria-hidden="true" />
      <div id="app" ref={rootRef}>
        <SiteHeader />
        <main id="main" className="z-landing-root">
          <div dangerouslySetInnerHTML={htmlRef.current} />
          {children}
        </main>
        <SiteFooter />
      </div>
    </>
  );
}
