"use client";
/**
 * Page motion of the final UI design, done with the Web Animations API instead of GSAP so the
 * app needs no extra dependency. Mirrors the design: header copy and tiles enter, cards rise in,
 * meters fill, counters count up, header tiles rotate and drift with scroll, the passport card
 * follows the pointer. Everything is skipped when the user prefers reduced motion.
 */
import { useEffect } from "react";

const EASE_OUT = "cubic-bezier(.22,1,.36,1)";
const BACK_OUT = "cubic-bezier(.34,1.56,.64,1)";

const reduced = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function onceVisible(el: Element, run: () => void) {
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (e.isIntersecting) {
          io.disconnect();
          run();
        }
      }
    },
    { rootMargin: "0px 0px -2% 0px" }
  );
  io.observe(el);
  return () => io.disconnect();
}

/** Runs entrance animations for the current page. `key` should change on route change. */
export function useZuiMotion(key: string) {
  useEffect(() => {
    if (reduced()) return;
    const main = document.getElementById("main");
    if (!main) return;
    const cleanups: (() => void)[] = [];

    // Wait one frame so the new page markup is in place.
    const raf = requestAnimationFrame(() => {
      main.querySelectorAll<HTMLElement>(".ph-copy > *").forEach((el, i) =>
        el.animate([{ transform: "translateY(26px)", opacity: 0 }, { transform: "none", opacity: 1 }], {
          duration: 600,
          delay: i * 60,
          easing: EASE_OUT,
          fill: "backwards",
        })
      );
      main.querySelectorAll<SVGGElement>(".ph-geo .ph-tile").forEach((el, i) => {
        el.style.transformBox = "fill-box";
        el.style.transformOrigin = "50% 50%";
        el.animate([{ scale: "0" }, { scale: "1" }], { duration: 700, delay: i * 70, easing: BACK_OUT, fill: "backwards" });
      });

      const fold = window.innerHeight;
      let k = 0;
      main.querySelectorAll<HTMLElement>(".z-card").forEach((card) => {
        const play = (delay: number) =>
          card.animate([{ transform: "translateY(34px)", opacity: 0 }, { transform: "none", opacity: 1 }], {
            duration: 600,
            delay,
            easing: EASE_OUT,
            fill: "backwards",
          });
        if (card.getBoundingClientRect().top < fold) play(80 + k++ * 55);
        else {
          card.style.opacity = "0";
          cleanups.push(
            onceVisible(card, () => {
              card.style.opacity = "";
              play(0);
            })
          );
        }
      });

      main.querySelectorAll<HTMLElement>(".z-meter i, .bar i, .v13-segments i.done, .v13-ratio-rail i").forEach((el) => {
        el.style.transformOrigin = "left center";
        cleanups.push(
          onceVisible(el, () =>
            el.animate([{ transform: "scaleX(0)" }, { transform: "scaleX(1)" }], {
              duration: 1000,
              delay: 250,
              easing: EASE_OUT,
              fill: "backwards",
            })
          )
        );
      });

      main
        .querySelectorAll<HTMLElement>(".v10-position, .z-list a, .tier-row, tbody tr, .z-facts > div")
        .forEach((el, i) =>
          cleanups.push(
            onceVisible(el, () =>
              el.animate([{ transform: "translateX(-18px)", opacity: 0 }, { transform: "none", opacity: 1 }], {
                duration: 450,
                delay: 200 + Math.min(i, 10) * 45,
                easing: EASE_OUT,
                fill: "backwards",
              })
            )
          )
        );

      main.querySelectorAll<HTMLElement>(".z-stage .passport").forEach((el) =>
        el.animate([{ transform: "perspective(900px) rotateY(-70deg)" }, { transform: "perspective(900px) rotateY(0deg)" }], {
          duration: 1100,
          easing: EASE_OUT,
        })
      );
    });

    return () => {
      cancelAnimationFrame(raf);
      cleanups.forEach((c) => c());
    };
  }, [key]);

  // Scroll-linked header tiles and block art; pointer-following passport.
  useEffect(() => {
    if (reduced()) return;
    let frame = 0;
    const apply = () => {
      frame = 0;
      const y = window.scrollY;
      const p = Math.min(1, y / 500);
      document.querySelectorAll<SVGGElement>("#main .ph-geo .ph-tile").forEach((el, i) => {
        el.style.transformBox = "fill-box";
        el.style.transformOrigin = "50% 50%";
        el.style.transform = `rotate(${(i % 2 ? 90 : -90) * p}deg)`;
      });
      document.querySelectorAll<SVGElement>("#main .ph-geo").forEach((el) => {
        el.style.transform = `translateY(${Math.min(1, y / 400) * 46}px)`;
      });
      document.querySelectorAll<SVGElement>("#main .z-solid .block-art").forEach((el) => {
        const box = el.parentElement?.getBoundingClientRect();
        if (!box) return;
        const t = Math.max(0, Math.min(1, (window.innerHeight - box.top) / (window.innerHeight + box.height)));
        el.style.transform = `translateY(${-26 + t * 60}px)`;
      });
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(apply);
    };
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      const el = (e.target as Element | null)?.closest?.("[data-reflect]") as HTMLElement | null;
      if (!el) return;
      const b = el.getBoundingClientRect();
      if (!b.width || !b.height) return;
      const x = Math.max(0, Math.min(1, (e.clientX - b.left) / b.width));
      const yy = Math.max(0, Math.min(1, (e.clientY - b.top) / b.height));
      el.style.setProperty("--mx", `${x * 100}%`);
      el.style.setProperty("--my", `${yy * 100}%`);
      el.style.setProperty("--rx", `${(0.5 - yy) * 11}deg`);
      el.style.setProperty("--ry", `${(x - 0.5) * 13}deg`);
    };
    const onOut = (e: PointerEvent) => {
      const el = (e.target as Element | null)?.closest?.("[data-reflect]") as HTMLElement | null;
      if (el && !el.contains(e.relatedTarget as Node | null)) {
        ["--mx", "--my", "--rx", "--ry"].forEach((k) => el.style.removeProperty(k));
      }
    };
    apply();
    window.addEventListener("scroll", onScroll, { passive: true });
    document.addEventListener("pointermove", onMove, { passive: true });
    document.addEventListener("pointerout", onOut);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
      document.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerout", onOut);
    };
  }, [key]);
}

/** Counts a number up from zero once, then shows the exact final text. */
export function useCountUp(ref: React.RefObject<HTMLElement | null>, end: number, format: (v: number) => string, final: string) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.textContent = final;
    if (reduced() || !Number.isFinite(end) || end <= 0) return;
    let raf = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / 1100);
      const eased = 1 - Math.pow(1 - t, 3);
      el.textContent = t < 1 ? format(end * eased) : final;
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [end, final]);
}
