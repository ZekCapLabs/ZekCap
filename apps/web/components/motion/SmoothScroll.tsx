"use client";

import { useEffect } from "react";
import Lenis from "lenis";
import { prefersReducedMotion } from "../../lib/motion";

/** Scrolls to `y`, gliding with the inertia scroller when it is on. */
export function scrollToY(y: number) {
  const lenis = (window as unknown as { __zekcapLenis?: Lenis }).__zekcapLenis;
  if (lenis) lenis.scrollTo(y, { duration: 1.2 });
  else window.scrollTo({ top: y, behavior: prefersReducedMotion() ? "auto" : "smooth" });
}

/** Inertia scrolling; in-page anchors glide. Off for reduced motion. */
export function SmoothScroll() {
  useEffect(() => {
    if (prefersReducedMotion()) return;
    const lenis = new Lenis({ duration: 1.2, easing: (t) => Math.min(1, 1.001 - Math.pow(2, -10 * t)) });
    (window as unknown as { __zekcapLenis?: Lenis }).__zekcapLenis = lenis;
    let raf = requestAnimationFrame(function loop(time) {
      lenis.raf(time);
      raf = requestAnimationFrame(loop);
    });
    const onClick = (e: MouseEvent) => {
      const a = (e.target as HTMLElement).closest?.('a[href^="#"]');
      const id = a?.getAttribute("href")?.slice(1);
      const target = id ? document.getElementById(id) : null;
      if (target) {
        e.preventDefault();
        lenis.scrollTo(target, { offset: -80 });
      }
    };
    document.addEventListener("click", onClick);
    return () => {
      cancelAnimationFrame(raf);
      lenis.destroy();
      delete (window as unknown as { __zekcapLenis?: Lenis }).__zekcapLenis;
      document.removeEventListener("click", onClick);
    };
  }, []);
  return null;
}
