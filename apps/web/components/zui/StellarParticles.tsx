"use client";

import React, { useEffect, useRef } from "react";

interface Particle {
  hx: number;
  hy: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  phase: number;
  speed: number;
  tone: number;
  ambient: boolean;
}

interface Palette {
  c1: string;
  c2: string;
  c3: string;
  c4: string;
  ring: string;
  glow: string;
}

function readPalette(): Palette {
  if (typeof document === "undefined") {
    return {
      c1: "#bccfff",
      c2: "#8aabff",
      c3: "#f6c431",
      c4: "#ffffff",
      ring: "rgba(138, 171, 255, 0.28)",
      glow: "rgba(138, 171, 255, 0.22)",
    };
  }
  const root = document.documentElement;
  const isLight = root.dataset.theme === "light";
  const cs = getComputedStyle(root);
  const accent = cs.getPropertyValue("--accent").trim() || (isLight ? "#1f4bc4" : "#8aabff");
  const accent2 = cs.getPropertyValue("--accent2").trim() || (isLight ? "#1f4bc4" : "#bccfff");
  const pop = cs.getPropertyValue("--pop").trim() || "#f6c431";
  const ink = cs.getPropertyValue("--ink").trim() || (isLight ? "#17181c" : "#f3f0e8");
  return isLight
    ? {
        c1: accent,
        c2: "#2456d6",
        c3: ink,
        c4: "#4b6fd8",
        ring: "rgba(31, 75, 196, 0.22)",
        glow: "rgba(31, 75, 196, 0.14)",
      }
    : {
        c1: accent2,
        c2: accent,
        c3: pop,
        c4: ink,
        ring: "rgba(188, 207, 255, 0.26)",
        glow: "rgba(138, 171, 255, 0.22)",
      };
}

/**
 * Rasterizes the official Stellar emblem (hollow tilted planet ring sliced by two
 * parallel diagonal beams) offscreen and extracts dense coordinates for particles.
 */
function sampleStellarPoints(logicalSize: number): Particle[] {
  const maskSize = 320;
  const off = document.createElement("canvas");
  off.width = maskSize;
  off.height = maskSize;
  const ctx = off.getContext("2d");
  if (!ctx) return [];

  const cx = maskSize / 2;
  const cy = maskSize / 2;
  const r = maskSize * 0.24;
  const ringStroke = maskSize * 0.056;
  const barStroke = maskSize * 0.044;
  const barHalfLen = maskSize * 0.365;
  const barOffset = maskSize * 0.056;
  const cutGap = maskSize * 0.092;
  const tilt = -0.43; // ~-24.6 deg iconic Stellar tilt

  ctx.clearRect(0, 0, maskSize, maskSize);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(tilt);

  // Outer planet ring
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = ringStroke;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.stroke();

  // Clear diagonal band gap cleanly through the circle edges
  ctx.globalCompositeOperation = "destination-out";
  ctx.fillStyle = "#000000";
  ctx.fillRect(-barHalfLen - 16, -cutGap, (barHalfLen + 16) * 2, cutGap * 2);

  // Draw the two parallel Stellar beams extending past the ring
  ctx.globalCompositeOperation = "source-over";
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = barStroke;
  ctx.lineCap = "round";
  for (const y of [-barOffset, barOffset]) {
    ctx.beginPath();
    ctx.moveTo(-barHalfLen, y);
    ctx.lineTo(barHalfLen, y);
    ctx.stroke();
  }
  ctx.restore();

  const img = ctx.getImageData(0, 0, maskSize, maskSize).data;
  const particles: Particle[] = [];
  const scale = logicalSize / maskSize;
  const step = 3;

  // Deterministic PRNG so layout looks balanced across SSR/hydration and renders
  let seed = 0x57e11a4;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0xffffffff;
  };

  for (let py = 0; py < maskSize; py += step) {
    for (let px = 0; px < maskSize; px += step) {
      const alpha = img[(py * maskSize + px) * 4 + 3];
      if (alpha < 120) continue;
      if (rand() > 0.78) continue;

      const hx = (px + (rand() - 0.5) * 1.4) * scale;
      const hy = (py + (rand() - 0.5) * 1.4) * scale;
      const angle = rand() * Math.PI * 2;
      const spread = (6 + rand() * 14) * (logicalSize / 320);

      particles.push({
        hx,
        hy,
        x: hx + Math.cos(angle) * spread,
        y: hy + Math.sin(angle) * spread,
        vx: 0,
        vy: 0,
        size: (1.05 + rand() * 1.15) * (logicalSize / 340),
        phase: rand() * Math.PI * 2,
        speed: 0.9 + rand() * 1.2,
        tone: rand(),
        ambient: false,
      });
    }
  }

  // Subtle orbital cosmic stardust around the Stellar emblem
  const center = logicalSize / 2;
  for (let i = 0; i < 64; i++) {
    const angle = rand() * Math.PI * 2;
    const dist = logicalSize * (0.31 + rand() * 0.16);
    const hx = center + Math.cos(angle) * dist;
    const hy = center + Math.sin(angle) * dist;
    particles.push({
      hx,
      hy,
      x: hx,
      y: hy,
      vx: 0,
      vy: 0,
      size: 0.9 + rand() * 1.1,
      phase: rand() * Math.PI * 2,
      speed: 0.45 + rand() * 0.65,
      tone: rand(),
      ambient: true,
    });
  }

  return particles;
}

export function StellarParticles() {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let logicalSize = Math.max(220, Math.min(360, wrap.clientWidth || 320));
    let dpr = Math.min(2, window.devicePixelRatio || 1);
    let particles = sampleStellarPoints(logicalSize);
    let palette = readPalette();
    let visible = true;
    let raf = 0;
    let lastTime = performance.now();

    const pointer = { x: -9999, y: -9999, active: false };

    const applySize = () => {
      const nextSize = Math.max(220, Math.min(360, wrap.clientWidth || 320));
      const nextDpr = Math.min(2, window.devicePixelRatio || 1);
      if (Math.abs(nextSize - logicalSize) > 8 || nextDpr !== dpr) {
        logicalSize = nextSize;
        dpr = nextDpr;
        particles = sampleStellarPoints(logicalSize);
      }
      canvas.width = Math.round(logicalSize * dpr);
      canvas.height = Math.round(logicalSize * dpr);
    };

    const drawFrame = (now: number) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;
      const t = now * 0.001;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, logicalSize, logicalSize);

      const cx = logicalSize / 2;
      const cy = logicalSize / 2;

      // Soft radial atmosphere behind emblem
      const bg = ctx.createRadialGradient(cx, cy, logicalSize * 0.04, cx, cy, logicalSize * 0.44);
      bg.addColorStop(0, palette.glow);
      bg.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, logicalSize, logicalSize);

      // Subtle dashed orbital ring frame
      ctx.save();
      ctx.translate(cx, cy);
      if (!reducedMotion) ctx.rotate(t * 0.06);
      ctx.strokeStyle = palette.ring;
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 7]);
      ctx.beginPath();
      ctx.arc(0, 0, logicalSize * 0.41, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      const repulseRadius = logicalSize * 0.22;
      const repulseSq = repulseRadius * repulseRadius;

      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        const driftX = reducedMotion
          ? 0
          : Math.cos(t * p.speed + p.phase) * (p.ambient ? 5.2 : 1.15);
        const driftY = reducedMotion
          ? 0
          : Math.sin(t * (p.speed * 0.85) + p.phase) * (p.ambient ? 5.2 : 1.15);

        const targetX = p.hx + driftX;
        const targetY = p.hy + driftY;

        if (reducedMotion) {
          p.x = p.hx;
          p.y = p.hy;
        } else {
          // Spring toward target
          p.vx += (targetX - p.x) * Math.min(1, dt * 16);
          p.vy += (targetY - p.y) * Math.min(1, dt * 16);

          // Pointer repulsion
          if (pointer.active) {
            const dx = p.x - pointer.x;
            const dy = p.y - pointer.y;
            const distSq = dx * dx + dy * dy;
            if (distSq > 0.5 && distSq < repulseSq) {
              const dist = Math.sqrt(distSq);
              const force = ((repulseRadius - dist) / repulseRadius) * 280 * dt;
              p.vx += (dx / dist) * force;
              p.vy += (dy / dist) * force;
            }
          }

          p.vx *= 0.76;
          p.vy *= 0.76;
          p.x += p.vx;
          p.y += p.vy;
        }

        ctx.globalAlpha = p.ambient
          ? 0.28 + 0.2 * Math.sin(t * p.speed + p.phase)
          : 0.72 + 0.24 * Math.sin(t * p.speed + p.phase);

        if (p.tone < 0.52) ctx.fillStyle = palette.c1;
        else if (p.tone < 0.84) ctx.fillStyle = palette.c2;
        else if (p.tone < 0.94) ctx.fillStyle = palette.c4;
        else ctx.fillStyle = palette.c3;

        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    };

    const loop = (now: number) => {
      raf = 0;
      if (!visible || document.hidden || reducedMotion) return;
      drawFrame(now);
      raf = requestAnimationFrame(loop);
    };

    const startLoop = () => {
      if (reducedMotion) {
        drawFrame(performance.now());
        return;
      }
      if (!raf && visible && !document.hidden) {
        lastTime = performance.now();
        raf = requestAnimationFrame(loop);
      }
    };

    applySize();
    drawFrame(performance.now());
    startLoop();

    const ro = new ResizeObserver(() => {
      applySize();
      drawFrame(performance.now());
    });
    ro.observe(wrap);

    const io = new IntersectionObserver(
      (entries) => {
        visible = entries.some((e) => e.isIntersecting);
        if (visible) startLoop();
        else if (raf) {
          cancelAnimationFrame(raf);
          raf = 0;
        }
      },
      { threshold: 0.05 }
    );
    io.observe(wrap);

    const mo = new MutationObserver(() => {
      palette = readPalette();
      if (reducedMotion) drawFrame(performance.now());
    });
    mo.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "data-palette"],
    });

    const onVisibility = () => {
      if (!document.hidden && visible) startLoop();
    };
    document.addEventListener("visibilitychange", onVisibility);

    const onMove = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / Math.max(1, rect.width)) * logicalSize;
      pointer.y = ((e.clientY - rect.top) / Math.max(1, rect.height)) * logicalSize;
      pointer.active = true;
    };
    const onLeave = () => {
      pointer.active = false;
    };
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerleave", onLeave);

    return () => {
      if (raf) cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      mo.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerleave", onLeave);
    };
  }, []);

  return (
    <div ref={wrapRef} className="stellar-particles-wrap">
      <canvas
        ref={canvasRef}
        className="stellar-particles-canvas"
        role="img"
        aria-label="Stellar XLM logo particle animation"
      />
    </div>
  );
}
