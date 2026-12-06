/**
 * Scroll motion of the landing page from the final UI design, without an animation library:
 * pinned horizontal story sections, the pinned market deck, scrubbed parallax and one-shot reveals.
 * Pinning uses position: sticky inside a taller section; every scrubbed value is recomputed from
 * the element's bounding box on each animation frame.
 */

import { scrollToY } from "../motion/SmoothScroll";

type Cleanup = () => void;
type Scrub = { host: Element; range: (r: DOMRect, vh: number) => number; apply: (p: number) => void };

const clamp = (v: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** 'top bottom' to 'bottom top' of the host. */
const through = (r: DOMRect, vh: number) => clamp((vh - r.top) / (vh + r.height));

export const motionAllowed = () =>
  typeof window !== "undefined" && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export interface MarketDeckApi {
  /** Called with the index of the market in front. */
  onActive: (i: number) => void;
}

export function installLandingMotion(root: HTMLElement, deckApi: MarketDeckApi): Cleanup & { deckJump: ((i: number) => void) | null } {
  const cleanups: Cleanup[] = [];
  const scrubs: Scrub[] = [];
  const frameHooks: (() => boolean)[] = [];
  const allowed = motionAllowed();
  const wide = () => window.innerWidth >= 900 && window.innerHeight >= 600;

  const progressBar = document.getElementById("reading-progress");
  /** Sections that pin; while one fills the screen the landing nav slides away. */
  const pinRoots: HTMLElement[] = [];

  // ---- horizontal story sections ------------------------------------------------------
  const stories = allowed && wide() ? [...root.querySelectorAll<HTMLElement>(".hz")] : [];
  const storyState = stories.map((sec) => {
    sec.classList.add("is-horizontal");
    pinRoots.push(sec);
    const pin = sec.querySelector<HTMLElement>(".hz-pin")!;
    const track = sec.querySelector<HTMLElement>(".hz-track")!;
    const panels = [...sec.querySelectorAll<HTMLElement>(".hz-panel")];
    const buttons = [...sec.querySelectorAll<HTMLElement>("[data-hz-jump]")];
    const count = sec.querySelector<HTMLElement>(".hz-count span");
    const n = panels.length;
    pin.style.position = "sticky";
    pin.style.top = "0";
    const dist = () => Math.round(window.innerWidth * (n - 1) * 0.7);
    const size = () => {
      sec.style.height = `${window.innerHeight + dist()}px`;
    };
    size();
    let shown = -1;
    let x = 0;
    const paint = () => {
      const r = sec.getBoundingClientRect();
      const target = clamp(-r.top / dist()) * (n - 1);
      x = lerp(x, target, 0.22);
      if (Math.abs(x - target) < 0.001) x = target;
      track.style.transform = `translate3d(${(-100 * x) / n}%,0,0)`;
      const active = Math.round(x);
      if (active !== shown) {
        shown = active;
        if (count) count.textContent = `0${active + 1}`;
        buttons.forEach((b, i) => (i === active ? b.setAttribute("aria-current", "step") : b.removeAttribute("aria-current")));
        panels[active]?.querySelector(".readiness-peak")?.classList.add("peak-active");
      }
      const moving = x !== target;
      buttons.forEach((b, i) => b.style.setProperty("--fill", String(clamp(x - i + 1))));
      panels.forEach((panel, i) => {
        if (!i) return;
        const t = clamp(x - (i - 1));
        const k = 1 - t;
        const num = panel.querySelector<HTMLElement>(".hz-num");
        if (num) num.style.transform = `translateX(${k * 180}px)`;
        panel.querySelectorAll<HTMLElement>(".hz-chapter,.hz-copy h3,.hz-copy p,.hz-detail").forEach((el, j) => {
          el.style.transform = `translateX(${k * (90 + j * 45)}px)`;
          el.style.opacity = String(t);
        });
        const card = panel.querySelector<HTMLElement>(".hz-card");
        if (card) card.style.transform = `translateY(${k * 90}px) rotate(${k * 5}deg) scale(${0.9 + 0.1 * t})`;
        panel.querySelectorAll<SVGElement>(".hz-geo>*").forEach((el, j) => {
          el.style.transform = `translateX(${k * (j + 1) * 60}px) rotate(${k * (j % 2 ? 90 : -90)}deg) scale(${0.4 + 0.6 * t})`;
        });
      });
      return moving;
    };
    const goTo = (i: number) => {
      const top = window.scrollY + sec.getBoundingClientRect().top;
      scrollToY(top + (dist() * clamp(i, 0, n - 1)) / (n - 1));
    };
    const click = (e: Event) => {
      const t = e.target as Element;
      const b = t.closest<HTMLElement>("[data-hz-jump]");
      if (b) goTo(Number(b.dataset.hzJump));
      if (t.closest("[data-hz-skip]")) {
        const r = sec.getBoundingClientRect();
        scrollToY(window.scrollY + r.bottom);
      }
    };
    const key = (e: KeyboardEvent) => {
      const r = sec.getBoundingClientRect();
      if (r.top > 1 || r.bottom < window.innerHeight - 1) return;
      if ((e.target as Element).matches?.("input,select,textarea")) return;
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        e.preventDefault();
        goTo(shown + (e.key === "ArrowRight" ? 1 : -1));
      }
    };
    sec.addEventListener("click", click);
    document.addEventListener("keydown", key);
    frameHooks.push(paint);
    cleanups.push(() => {
      sec.removeEventListener("click", click);
      document.removeEventListener("keydown", key);
      sec.classList.remove("is-horizontal");
      sec.style.height = "";
      pin.style.position = "";
      pin.style.top = "";
      track.style.transform = "";
    });
    return { size };
  });

  // ---- pinned market deck ---------------------------------------------------------------
  const mkx = root.querySelector<HTMLElement>(".mkx");
  const mkPin = mkx?.querySelector<HTMLElement>(".mkx-pin");
  const showcase = mkx?.querySelector<HTMLElement>(".market-showcase");
  let deckSize: (() => void) | null = null;
  let deckJump: ((i: number) => void) | null = null;
  if (allowed && wide() && window.innerHeight >= 640 && mkx && mkPin && showcase) {
    mkx.classList.add("is-pinned");
    pinRoots.push(mkx);
    const cards = [...showcase.querySelectorAll<HTMLElement>("[data-market-card]")];
    const list = [...mkx.querySelectorAll<HTMLElement>(".v7-market-list>div")];
    const deck = showcase.querySelector<HTMLElement>(".market-deck");
    const bar = mkx.querySelector<HTMLElement>(".mkx-progress");
    const ghost = mkPin.querySelector<HTMLElement>(".mkx-ghost");
    const head = mkPin.querySelector("h2")?.parentElement as HTMLElement | undefined;
    const tokens = cards.map((c) => c.querySelector<SVGElement>(".native-token"));
    const n = cards.length;
    const fx = document.createElement("div");
    fx.className = "mkx-fx";
    fx.setAttribute("aria-hidden", "true");
    const shapes = (
      [
        ["circle", "--s:84px;left:-70px;top:12%;background:var(--pop)", 1.5],
        ["square", "--s:44px;right:1%;top:8%;background:var(--vermilion)", -1.9],
        ["ring", "--s:210px;right:-70px;bottom:6%", 1],
        ["triangle", "--s:62px;left:42%;bottom:2%;background:var(--accent)", -1.3],
      ] as const
    ).map(([c, css, sp]) => {
      const el = document.createElement("i");
      el.className = `px ${c}`;
      el.style.cssText = css;
      fx.appendChild(el);
      return [el, sp] as const;
    });
    mkPin.insertBefore(fx, mkPin.firstChild);
    mkPin.style.position = "sticky";
    mkPin.style.top = "0";
    const dist = () => Math.round(window.innerHeight * (n - 1) * 0.85);
    deckSize = () => {
      mkx.style.height = `${mkPin.offsetHeight + dist()}px`;
    };
    deckSize();
    let pos = 0;
    let shown = -1;
    let cardWidth = (cards[0]?.offsetWidth || 240) * 0.925;
    const paint = () => {
      const r = mkx.getBoundingClientRect();
      const p = clamp(-r.top / dist());
      const target = p * (n - 1);
      pos = lerp(pos, target, 0.16);
      if (Math.abs(pos - target) < 0.001) pos = target;
      cards.forEach((c, i) => {
        const d = i - pos;
        const a = Math.abs(d);
        const sc = 1 - Math.min(a, 1) * 0.14;
        const ry = Math.max(-28, Math.min(28, -d * 14));
        c.style.transform = `translateX(calc(-50% + ${d * cardWidth}px)) translateY(${Math.min(a, 1.5) * 14}px) scale(${sc}) rotateX(var(--rx)) rotateY(calc(var(--ry) + ${ry}deg))`;
        c.style.opacity = String(a <= 1 ? 1 - a * 0.4 : Math.max(0, 0.6 - (a - 1) * 0.6));
        c.style.visibility = a >= 2 ? "hidden" : "visible";
        c.style.pointerEvents = a >= 2 ? "none" : "auto";
        c.style.zIndex = String(10 - Math.round(a * 2));
        const active = String(a < 0.5);
        if (c.dataset.active !== active) {
          c.dataset.active = active;
          c.setAttribute("aria-pressed", active);
        }
        const t = tokens[i];
        if (t) {
          t.style.transformOrigin = "50% 50%";
          t.style.transform = `translateX(${-d * 30}px) rotate(${-d * 24}deg)`;
        }
      });
      list.forEach((el, i) => {
        const a = Math.min(Math.abs(i - pos), 1);
        el.style.opacity = String(1 - a * 0.6);
        el.style.transform = `translateX(${(1 - a) * 10}px)`;
      });
      deck?.style.setProperty("--gx", `${-pos * 60}px`);
      deck?.style.setProperty("--gy", `${-pos * 24}px`);
      shapes.forEach(([el, sp]) => {
        el.style.transform = `translateY(${(0.5 - p) * sp * 260}px) rotate(${(p - 0.5) * sp * 140}deg)`;
      });
      if (ghost) ghost.style.transform = `translate3d(${(pos / Math.max(1, n - 1) - 0.5) * -160}px,-50%,0)`;
      if (head) head.style.transform = `translateY(${(0.5 - p) * 36}px)`;
      bar?.style.setProperty("--p", String(p));
      const idx = Math.max(0, Math.min(n - 1, Math.round(pos)));
      if (idx !== shown) {
        shown = idx;
        deckApi.onActive(idx);
      }
      return pos !== target;
    };
    deckJump = (i: number) => {
      const top = window.scrollY + mkx.getBoundingClientRect().top;
      scrollToY(top + (dist() * clamp(i, 0, n - 1)) / (n - 1));
    };
    const resize = () => {
      cardWidth = (cards[0]?.offsetWidth || 240) * 0.925;
    };
    window.addEventListener("resize", resize);
    frameHooks.push(paint);
    cleanups.push(() => {
      window.removeEventListener("resize", resize);
      fx.remove();
      mkx.classList.remove("is-pinned");
      mkx.style.height = "";
      mkPin.style.position = "";
      mkPin.style.top = "";
      cards.forEach((c) => {
        c.style.transform = c.style.opacity = c.style.visibility = c.style.pointerEvents = c.style.zIndex = "";
      });
      tokens.forEach((t) => {
        if (t) t.style.transform = t.style.transformOrigin = "";
      });
      list.forEach((el) => {
        el.style.opacity = el.style.transform = "";
      });
      if (ghost) ghost.style.transform = "";
      if (head) head.style.transform = "";
    });
  }

  // ---- scrubbed parallax ----------------------------------------------------------------
  if (allowed) {
    const added: HTMLElement[] = [];
    const px = (sel: string, cls: string, css: string, speed: number) => {
      const host = root.querySelector(sel);
      if (!host) return;
      const el = document.createElement("i");
      el.className = `px ${cls}`;
      el.style.cssText = css;
      el.setAttribute("aria-hidden", "true");
      host.classList.add("px-host");
      host.appendChild(el);
      added.push(el);
      scrubs.push({
        host,
        range: through,
        apply: (p) => {
          el.style.transform = `translateY(${lerp(speed * 150, -speed * 150, p)}px) rotate(${lerp(-speed * 35, speed * 35, p)}deg)`;
        },
      });
    };
    px("#identity-section", "circle", "--s:90px;left:-82px;top:16%;background:var(--pop)", 1.4);
    px("#identity-section", "square", "--s:46px;right:2%;top:10%;background:var(--vermilion)", -1.8);
    px("#identity-section", "ring", "--s:190px;right:-60px;bottom:4%", 0.9);
    px("#credit-section", "quarter", "--s:130px;right:-86px;top:9%;background:var(--accent)", 1.3);
    px("#credit-section", "triangle", "--s:60px;left:-14px;bottom:12%;background:var(--vermilion)", -1.6);
    px(".z-liquidity", "circle", "--s:70px;right:4%;top:14%;background:var(--vermilion)", 1.8);
    px(".z-liquidity", "triangle", "--s:80px;left:-24px;top:34%;background:var(--pop)", -1.1);
    px(".z-verify", "ring", "--s:230px;left:-90px;bottom:0", 1.1);
    px(".z-verify", "square", "--s:56px;right:0;top:10%;background:var(--pop)", -1.7);
    px("#faq", "quarter", "--s:110px;right:-92px;top:3%;background:var(--vermilion)", 1.2);
    px("#faq", "circle", "--s:38px;left:-6px;bottom:10%;background:var(--accent)", -2);
    cleanups.push(() => added.forEach((el) => el.remove()));

    root.querySelectorAll<HTMLElement>(".landingsec:not(.mkx-pin) h2").forEach((h) => {
      const sec = h.closest(".landingsec");
      const parent = h.parentElement;
      if (!sec || !parent || sec.classList.contains("fq")) return;
      scrubs.push({ host: sec, range: through, apply: (p) => (parent.style.transform = `translateY(${lerp(46, -46, p)}px)`) });
    });
    (
      [
        [".folio .stellar-stage", 40],
        [".v7-capital .v13-mark", 40],
        [".z-verify>div:last-child", -50],
        [".v10-calc", 24],
        [".motion-footer .footer-top", 30],
      ] as const
    ).forEach(([sel, d]) =>
      root.querySelectorAll<HTMLElement>(sel).forEach((el, i) => {
        const amp = d * (1 + i * 0.25);
        scrubs.push({ host: el.parentElement ?? el, range: through, apply: (p) => (el.style.transform = `translateY(${lerp(amp, -amp, p)}px)`) });
      })
    );
    root.querySelectorAll<HTMLElement>(".folio-sheet").forEach((el, i) => {
      const folio = root.querySelector(".folio");
      if (!folio) return;
      scrubs.push({ host: folio, range: through, apply: (p) => (el.style.transform = `rotate(${lerp(i ? 2 : -2, i ? -16 : 16, p)}deg)`) });
    });
    root.querySelectorAll<HTMLElement>(".v7-tier-bar i").forEach((el) => {
      el.style.transformOrigin = "left center";
      scrubs.push({
        host: el,
        range: (r, vh) => clamp((vh * 0.95 - r.top) / (vh * 0.4)),
        apply: (p) => (el.style.transform = `scaleX(${p})`),
      });
    });
    const fin = root.querySelector(".fin");
    if (fin) {
      fin.querySelectorAll<HTMLElement>("[data-speed]").forEach((el) => {
        const v = Number(el.dataset.speed);
        scrubs.push({
          host: fin,
          range: through,
          apply: (p) => (el.style.transform = `translateY(${lerp(v * 170, -v * 90, p)}px) rotate(${lerp(-v * 25, v * 25, p)}deg)`),
        });
      });
      fin.querySelectorAll<HTMLElement>("[data-slide]").forEach((el) => {
        const s = Number(el.dataset.slide) * 18;
        scrubs.push({
          host: fin,
          range: (r, vh) => clamp((vh - r.top) / (vh * 0.85)),
          apply: (p) => (el.style.transform = `translateX(${lerp(s, 0, p)}%)`),
        });
      });
    }
    // identity tiles drift apart and the passport tilts as the section scrolls by
    const identity = root.querySelector("#identity-section");
    if (identity) {
      const groups = [...identity.querySelectorAll<SVGGElement>(".v14-tiles > g")];
      const pass = identity.querySelector<HTMLElement>(".v14-pass");
      scrubs.push({
        host: identity,
        range: (r) => clamp((76 - r.top) / Math.max(1, r.height + 76)),
        apply: (p) => {
          groups.forEach((g) => {
            const t = g.firstElementChild as SVGGElement | null;
            const x = (Number(t?.dataset.x ?? 1.5) - 1.5) * 44 * p;
            const y = (Number(t?.dataset.y ?? 1.5) - 1.5) * 30 * p;
            g.style.translate = `${x}px ${y}px`;
          });
          if (pass) pass.style.transform = `translateY(${-16 * p}%) rotate(${9 * p}deg)`;
        },
      });
    }
  }

  // ---- one frame loop for everything scrubbed -----------------------------------------
  let raf = 0;
  const tick = () => {
    raf = 0;
    const vh = window.innerHeight;
    for (const s of scrubs) {
      const r = s.host.getBoundingClientRect();
      if (r.bottom < -vh || r.top > vh * 2) continue;
      s.apply(s.range(r, vh));
    }
    let moving = false;
    for (const f of frameHooks) moving = f() || moving;
    const pinned = pinRoots.some((el) => {
      const r = el.getBoundingClientRect();
      return r.top <= 100 && r.bottom >= vh;
    });
    document.body.classList.toggle("hz-active", pinned);
    if (progressBar) {
      const max = document.documentElement.scrollHeight - vh;
      progressBar.style.transform = `scaleX(${max > 0 ? clamp(window.scrollY / max) : 0})`;
    }
    // keep easing pinned sections until they settle
    if (moving) raf = requestAnimationFrame(tick);
  };
  const schedule = () => {
    if (!raf) raf = requestAnimationFrame(tick);
  };
  const onResize = () => {
    storyState.forEach((s) => s.size());
    deckSize?.();
    schedule();
  };
  window.addEventListener("scroll", schedule, { passive: true });
  window.addEventListener("resize", onResize);
  schedule();
  cleanups.push(() => {
    window.removeEventListener("scroll", schedule);
    window.removeEventListener("resize", onResize);
    if (raf) cancelAnimationFrame(raf);
    if (progressBar) progressBar.style.transform = "scaleX(0)";
    document.body.classList.remove("hz-active");
  });

  // ---- entrance and one-shot reveals ----------------------------------------------------
  if (allowed) {
    const ease = "cubic-bezier(.2,.8,.2,1)";
    if (window.scrollY < 80) {
      root.querySelectorAll<HTMLElement>(".v14-line>span").forEach((el, i) =>
        el.animate([{ transform: "translateY(110%)" }, { transform: "translateY(0)" }], { duration: 1000, delay: i * 90, easing: "cubic-bezier(.16,1,.3,1)", fill: "backwards" })
      );
      root.querySelectorAll<HTMLElement>(".v14-copy>p,.v14-copy>.v11-actions").forEach((el, i) =>
        el.animate([{ transform: "translateY(20px)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 700, delay: 250 + i * 60, easing: ease, fill: "backwards" })
      );
    }
    const io = new IntersectionObserver(
      (entries) =>
        entries.forEach((e) => {
          if (!e.isIntersecting) return;
          io.unobserve(e.target);
          const el = e.target as HTMLElement;
          const kind = el.dataset.reveal;
          if (kind === "class") {
            el.classList.add("revealed");
            return;
          }
          if (kind === "tiles") {
            el.querySelectorAll<SVGGElement>(".tile").forEach((t) =>
              t.animate([{ transform: "scale(0) rotate(-90deg)" }, { transform: "none" }], {
                duration: 900,
                delay: Math.random() * 540,
                easing: "cubic-bezier(.34,1.56,.64,1)",
                fill: "backwards",
              })
            );
            return;
          }
          const from = kind === "x" ? "translateX(-40px)" : `translateY(${kind === "lg" ? 48 : 28}px)`;
          el.animate([{ transform: from, opacity: 0 }, { transform: "none", opacity: 1 }], {
            duration: 800,
            delay: Number(el.dataset.revealDelay ?? 0),
            easing: "cubic-bezier(.22,1,.36,1)",
            fill: "backwards",
          });
        }),
      { rootMargin: "0px 0px -12% 0px" }
    );
    const watch = (sel: string, kind: string, stagger = 0) =>
      root.querySelectorAll<HTMLElement>(sel).forEach((el, i) => {
        el.dataset.reveal = kind;
        if (stagger) el.dataset.revealDelay = String(i * stagger);
        io.observe(el);
      });
    const tiles = root.querySelector<HTMLElement>("#identity-section .v14-art");
    if (tiles) {
      tiles.dataset.reveal = "tiles";
      io.observe(tiles);
    }
    watch(".landingsec h2", "lg");
    watch(".motion-footer", "class");
    watch(".v7-tier-line", "x");
    watch(".v7-capital>div", "md", 120);
    watch(".v7-link-row,.fq-item", "md");
    watch(".fin-steps li", "lg", 120);
    cleanups.push(() => io.disconnect());

    const countRafs: number[] = [];
    const countIo = new IntersectionObserver(
      (entries) =>
        entries.forEach((e) => {
          if (!e.isIntersecting) return;
          countIo.unobserve(e.target);
          const el = e.target as HTMLElement;
          const to = Number.parseFloat(el.dataset.count ?? "");
          if (!Number.isFinite(to)) return;
          const dec = Number(el.dataset.dec ?? 0);
          const suf = el.dataset.suffix ?? "";
          const t0 = performance.now();
          const dur = 1100;
          const step = (t: number) => {
            const k = Math.min(1, (t - t0) / dur);
            const ease = 1 - Math.pow(1 - k, 3);
            el.textContent = `${(to * ease).toFixed(dec)}${suf}`;
            if (k < 1) countRafs.push(requestAnimationFrame(step));
          };
          countRafs.push(requestAnimationFrame(step));
        }),
      { threshold: 0.5 }
    );
    root.querySelectorAll<HTMLElement>("[data-count]").forEach((el) => countIo.observe(el));
    cleanups.push(() => {
      countIo.disconnect();
      countRafs.forEach((id) => cancelAnimationFrame(id));
    });
  }

  // ---- pause offscreen marquees and hero chip floats --------------------------------------
  const marqueeIo = new IntersectionObserver(
    (entries) =>
      entries.forEach((e) => {
        (e.target as HTMLElement).style.animationPlayState = e.isIntersecting ? "" : "paused";
      }),
    { rootMargin: "160px" }
  );
  root.querySelectorAll<HTMLElement>(".marquee-track").forEach((el) => marqueeIo.observe(el));

  const folioIo = new IntersectionObserver(
    (entries) => entries.forEach((e) => e.target.classList.toggle("is-off", !e.isIntersecting)),
    { rootMargin: "120px" }
  );
  root.querySelectorAll<HTMLElement>(".folio").forEach((el) => folioIo.observe(el));

  cleanups.push(() => {
    marqueeIo.disconnect();
    folioIo.disconnect();
  });

  return Object.assign(() => cleanups.forEach((f) => f()), { deckJump });
}
