"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import * as THREE from "three";
import { ArrowDown, ArrowRight, Lock, ShieldAlert } from "lucide-react";

const TOTAL_DOTS = 66_000;
const DUST_COUNT = 900;
const RING_COUNT = 96;
const RING_RADIUS_PX = 92;

const BUST_VERTEX_SHADER = `
attribute vec3 aNormal;
attribute float aRand;
attribute float aPart;
attribute vec2 aShade;

uniform float uTime;
uniform float uAssemble;
uniform float uSize;
uniform float uGlint;
uniform float uShine;
uniform vec2 uHead;
uniform vec3 uLight;
uniform vec2 uRingCenter;
uniform float uRingRadius;

varying float vBright;
varying float vAlpha;
varying float vPart;
varying float vGlint;
varying float vShine;

mat3 rotY(float a) {
  float c = cos(a);
  float s = sin(a);
  return mat3(c, 0.0, s, 0.0, 1.0, 0.0, -s, 0.0, c);
}

mat3 rotX(float a) {
  float c = cos(a);
  float s = sin(a);
  return mat3(1.0, 0.0, 0.0, 0.0, c, -s, 0.0, s, c);
}

void main() {
  float r2 = fract(sin(aRand * 91.7) * 43758.5453);
  float headMask = smoothstep(-1.15, -0.25, position.y);
  mat3 m = rotY(uHead.x * (0.25 + 0.75 * headMask)) * rotX(uHead.y * headMask);

  vec3 pivot = vec3(0.0, -0.55, 0.0);
  vec3 homePos = m * (position - pivot) + pivot;
  vec3 homeNorm = normalize(m * aNormal + vec3(0.0, 0.0, 1e-5));

  vec3 breathed = homePos + homeNorm * sin(uTime * 1.4 + aRand * 60.0) * 0.006;

  float t = clamp((uAssemble - aRand * 0.45) / 0.55, 0.0, 1.0);
  float e = t < 0.5 ? 4.0 * t * t * t : 1.0 - pow(-2.0 * t + 2.0, 3.0) * 0.5;

  float angle = aRand * 6.2831853 - 1.5707963;
  float ringR = uRingRadius * (1.0 + (r2 - 0.5) * 0.06);
  vec3 ringStart = vec3(
    uRingCenter.x + cos(angle) * ringR,
    uRingCenter.y - sin(angle) * ringR,
    0.0
  );

  vec3 arcOffset = vec3(
    sin(aRand * 40.0 + uTime * 0.3),
    cos(aRand * 31.0),
    0.9 + r2 * 1.4
  ) * sin(e * 3.14159265) * 0.45;

  vec3 worldPos = mix(ringStart, breathed, e) + arcOffset;

  vec3 toLight = uLight - worldPos;
  float d2 = dot(toLight, toLight);
  vec3 lDir = normalize(toLight + vec3(0.0, 0.0, 1e-5));
  float lit = max(dot(homeNorm, lDir), 0.0) / (1.0 + d2 * 0.32);

  vec3 keyDir = normalize(vec3(-0.5, 0.6, 0.7));
  float key = max(dot(homeNorm, keyDir), 0.0);

  vec3 viewNorm = normalize(normalMatrix * homeNorm + vec3(0.0, 0.0, 1e-5));
  float facing = viewNorm.z;
  float rim = pow(clamp(1.0 - abs(facing), 0.0, 1.0), 3.0);

  float b = 0.30 + key * 0.22 + lit * 1.5 + rim * 0.14;
  b *= mix(0.55, 1.0, smoothstep(-0.3, 0.25, facing));

  float ridge = aShade.x;
  float thin = aShade.y;
  b *= ridge > 0.0 ? (1.0 + ridge * 0.7) : (1.0 + ridge * 0.5);
  b += thin * (0.26 + key * 0.3);

  if (abs(aPart - 2.0) < 0.2) b *= 0.92;
  if (aPart > 2.5) b *= 0.80;
  if (abs(aPart - 4.0) < 0.2) b *= 0.74;
  b *= 0.7 + r2 * 0.5;

  float glint = aPart > 1.5 ? smoothstep(0.11, 0.0, abs(position.x - uGlint)) : 0.0;
  b += glint * 1.25;

  float band = homePos.y - homePos.x * 0.5 - uShine;
  float shine = exp(-band * band * 4.0);
  b += shine * 1.3;

  vec4 mv = modelViewMatrix * vec4(worldPos, 1.0);
  float depth = max(0.35, -mv.z);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = max(1.0, uSize * (0.45 + r2 * r2 * 1.3) * (1.0 + shine * 0.6) / depth);

  vBright = b;
  vAlpha = mix(0.75, 1.0, e);
  vPart = aPart;
  vGlint = glint;
  vShine = shine;
}
`;

const BUST_FRAGMENT_SHADER = `
uniform vec3 uInk;
uniform vec3 uBlue;
uniform vec3 uCream;
uniform vec3 uViolet;

varying float vBright;
varying float vAlpha;
varying float vPart;
varying float vGlint;
varying float vShine;

void main() {
  vec2 c = gl_PointCoord - 0.5;
  float r2 = dot(c, c);
  if (r2 > 0.25) discard;

  float alpha = exp(-16.0 * r2) * vAlpha;
  vec3 col = uInk;
  col = mix(col, uCream, clamp(vShine * 0.6, 0.0, 1.0));
  if (abs(vPart - 4.0) < 0.2) {
    col = mix(col, uBlue, 0.58);
    col = mix(col, uViolet, 0.24);
  } else if (abs(vPart - 2.0) < 0.2) {
    col = mix(col, uViolet, 0.22);
  }
  col = mix(col, uBlue, clamp(vGlint * 0.72, 0.0, 1.0));
  gl_FragColor = vec4(col * vBright * alpha, alpha);
}
`;

const LIGHT_VERTEX_SHADER = `
uniform float uSize;
uniform float uOn;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float depth = max(0.5, -mv.z);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = max(1.0, uSize * uOn / depth);
}
`;

const LIGHT_FRAGMENT_SHADER = `
uniform vec3 uCream;
uniform float uOn;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float r = length(c) * 2.0;
  if (r > 1.0) discard;
  float core = smoothstep(0.14, 0.08, r);
  float glow = exp(-4.0 * r) * 0.45 + exp(-12.0 * r) * 0.7;
  vec3 col = mix(uCream, vec3(1.0), core);
  float a = (core * 0.8 + glow) * uOn;
  gl_FragColor = vec4(col * a, a);
}
`;

const DUST_VERTEX_SHADER = `
attribute float aRand;
uniform float uTime;
uniform float uSize;
uniform float uOn;
varying float vBright;

void main() {
  vec3 p = position;
  float span = 12.0;
  p.y = mod(p.y + 6.0 + uTime * (0.03 + aRand * 0.05), span) - 6.0;
  p.x += sin(uTime * 0.2 + aRand * 40.0) * 0.15;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  float depth = max(0.5, -mv.z);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = max(1.0, uSize * (0.5 + aRand) / depth);
  vBright = (0.10 + aRand * 0.18) * uOn;
}
`;

const DUST_FRAGMENT_SHADER = `
uniform vec3 uInk;
varying float vBright;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float r2 = dot(c, c);
  if (r2 > 0.25) discard;
  float a = exp(-16.0 * r2) * vBright;
  gl_FragColor = vec4(uInk * a, a);
}
`;

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildZekCapPointCloudBuffers() {
  const positions = new Float32Array(TOTAL_DOTS * 3);
  const normals = new Float32Array(TOTAL_DOTS * 3);
  const rands = new Float32Array(TOTAL_DOTS);
  const parts = new Float32Array(TOTAL_DOTS);
  const shades = new Float32Array(TOTAL_DOTS * 2);

  const rng = mulberry32(0x5a454b43);
  let ptr = 0;
  let minFeatureX = 99;
  let maxFeatureX = -99;

  const pushDot = (
    x: number,
    y: number,
    z: number,
    nx: number,
    ny: number,
    nz: number,
    part: number,
    ridge: number,
    thin: number
  ) => {
    if (ptr >= TOTAL_DOTS) return;
    const invN = 1 / (Math.hypot(nx, ny, nz) || 1);
    const i3 = ptr * 3;
    const i2 = ptr * 2;
    positions[i3] = x;
    positions[i3 + 1] = y;
    positions[i3 + 2] = z;
    normals[i3] = nx * invN;
    normals[i3 + 1] = ny * invN;
    normals[i3 + 2] = nz * invN;
    rands[ptr] = ptr / TOTAL_DOTS;
    parts[ptr] = part;
    shades[i2] = Math.max(-1, Math.min(1, ridge));
    shades[i2 + 1] = Math.max(0, Math.min(1, thin));
    if (part >= 2) {
      if (x < minFeatureX) minFeatureX = x;
      if (x > maxFeatureX) maxFeatureX = x;
    }
    ptr++;
  };

  // Part 3 & 4 (20,000 dots): Wraparound Verifier Lens + Structural Keystone Frame
  // Dense central ZK visor torus wrapping smoothly across the focal plane
  const frameCount = 8_000;
  const lensCount = 12_000;
  const halfW = 1.05;
  const baseWrap = 0.36;

  for (let i = 0; i < frameCount; i++) {
    const u = rng();
    let x = 0;
    let y = 0;
    let z = 0;
    let ridge = 0.65;
    let thin = 0.15;

    if (u < 0.48) {
      // Brighter top structural bar
      x = (rng() * 2 - 1) * halfW;
      const xn = x / halfW;
      const topY = 0.28 - 0.08 * xn * xn;
      y = topY - Math.pow(rng(), 2.1) * 0.065;
      z = 0.72 - baseWrap * x * x + 0.025;
      ridge = 0.85;
    } else if (u < 0.72) {
      // Lower curved rim with central keystone notch
      x = (rng() * 2 - 1) * halfW;
      const xn = x / halfW;
      const notch = 0.11 * Math.exp(-Math.pow(x / 0.15, 2));
      const lowY = -0.14 + notch + 0.11 * Math.pow(xn, 4);
      y = lowY + (rng() - 0.5) * 0.024;
      z = 0.72 - baseWrap * x * x + 0.01;
      ridge = 0.45;
      thin = 0.25;
    } else {
      // Side temples & temple arms extending toward the outer shield ribs
      const side = rng() < 0.5 ? -1 : 1;
      if (rng() < 0.45) {
        x = side * halfW + (rng() - 0.5) * 0.02;
        y = -0.02 + (rng() - 0.5) * 0.22;
        z = 0.72 - baseWrap * x * x;
      } else {
        const armT = rng();
        x = side * (halfW + armT * 0.16);
        y = 0.18 - armT * 0.05 + (rng() - 0.5) * 0.02;
        z = 0.72 - baseWrap * halfW * halfW - armT * 0.75;
        thin = 0.55;
      }
    }
    pushDot(x, y, z, 2 * baseWrap * x, 0.12, 1, 3, ridge, thin);
  }

  for (let i = 0; i < lensCount; i++) {
    const x = (rng() * 2 - 1) * halfW * 0.97;
    const xn = x / halfW;
    const topY = 0.24 - 0.08 * xn * xn;
    const notch = 0.11 * Math.exp(-Math.pow(x / 0.15, 2));
    const lowY = -0.13 + notch + 0.11 * Math.pow(xn, 4);
    const y = lowY + rng() * Math.max(0.03, topY - lowY);
    const z = 0.705 - baseWrap * x * x + (rng() - 0.5) * 0.014;
    // Inner subtle grid ribbing inside the lens
    const gridRidge = Math.sin(x * 24) * Math.cos(y * 24) * 0.25;
    pushDot(x, y, z, 2 * baseWrap * x, 0, 1, 4, gridRidge, 0.1);
  }

  // Part 2 (8,000 dots): Delicate Halo Crown & Dual Orbital Market Rings
  const crownCount = 8_000;
  for (let i = 0; i < crownCount; i++) {
    const bucket = rng();
    if (bucket < 0.52) {
      // Gossamer inclined orbital halo crowning the ZK shield crest
      const a = rng() * Math.PI * 2;
      const rad = 0.86 + (rng() - 0.5) * 0.045;
      const x = Math.cos(a) * rad * 1.05;
      const y = 0.62 + Math.sin(a) * 0.24 + (rng() - 0.5) * 0.03;
      const z = Math.sin(a) * 0.52 - 0.08 + (rng() - 0.5) * 0.03;
      pushDot(x, y, z, x * 0.5, 0.75, z + 0.35, 2, Math.cos(a * 8) * 0.45, 0.72);
    } else {
      // Twin delicate Market A & Market B orbital arcs hugging the outer vault prism
      const side = rng() < 0.5 ? -1 : 1;
      const a = rng() * Math.PI * 2;
      const rx = 0.22 + (rng() - 0.5) * 0.035;
      const ry = 0.22 + (rng() - 0.5) * 0.035;
      const cx = side * 0.96 + Math.cos(a) * rx * 0.75;
      const cy = -0.32 + Math.sin(a) * ry;
      const cz = -0.18 + Math.sin(a * 2.0) * 0.14;
      pushDot(cx, cy, cz, cx, cy, cz + 0.5, 2, Math.sin(a * 6) * 0.5, 0.78);
    }
  }

  // Part 1 (remaining dots to exact 66,000): Geodesic Cryptographic Bust / Faceted Vault Core
  const ico = new THREE.IcosahedronGeometry(1.0, 2);
  const posAttr = ico.getAttribute("position");
  const triCount = Math.floor(posAttr.count / 3);
  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const triN = new THREE.Vector3();

  const remaining = TOTAL_DOTS - ptr;
  for (let i = 0; i < remaining; i++) {
    const mode = rng();
    if (mode < 0.84) {
      // Faceted main cryptographic core & vault silhouette
      const ti = Math.floor(rng() * triCount) * 3;
      vA.fromBufferAttribute(posAttr, ti);
      vB.fromBufferAttribute(posAttr, ti + 1);
      vC.fromBufferAttribute(posAttr, ti + 2);

      let u = rng();
      let v = rng();
      if (u + v > 1) {
        u = 1 - u;
        v = 1 - v;
      }
      const w = 1 - u - v;

      // Distance to nearest triangle edge -> crisp edge ridge highlights!
      const minBary = Math.min(u, v, w);
      const isEdge = minBary < 0.045;
      const ridge = isEdge ? 0.78 : -0.28 + rng() * 0.2;

      let px = vA.x * u + vB.x * v + vC.x * w;
      let py = vA.y * u + vB.y * v + vC.y * w;
      let pz = vA.z * u + vB.z * v + vC.z * w;

      // Sculpt proportions: poised head/crest taper top, structured shoulder/collar plinth bottom
      const taper = 1.0 - 0.14 * Math.max(0, py);
      px *= taper * 0.92;
      py *= 1.18;
      pz *= 0.76 * (1.0 - 0.08 * Math.abs(py));

      // Carve subtle collar / plinth V-crease on lower torso
      const lowerMask = Math.max(0, -0.35 - py);
      if (lowerMask > 0) {
        px *= 1.0 + lowerMask * 0.85;
        pz *= 1.0 + lowerMask * 0.3;
      }
      py -= 0.05;

      e1.subVectors(vB, vA);
      e2.subVectors(vC, vA);
      triN.crossVectors(e1, e2).normalize();
      pushDot(px, py, pz, triN.x, triN.y, triN.z, 1, ridge, isEdge ? 0.22 : 0.02);
    } else {
      // Sweeping collar & outer gossamer strands framing the vault shoulders
      const side = rng() < 0.5 ? -1 : 1;
      const t = rng();
      const x = side * (0.18 + t * 1.38) + (rng() - 0.5) * 0.06;
      const y = -1.55 + Math.pow(1 - t, 1.35) * 0.72 + (rng() - 0.5) * 0.05;
      const z = -0.15 + Math.sin(t * Math.PI) * 0.45 + (rng() - 0.5) * 0.06;
      const nx = side * 0.25;
      const ny = 0.65;
      const nz = 0.72;
      const collarRidge = t < 0.16 || Math.abs(t - 0.5) < 0.06 ? 0.82 : -0.15;
      pushDot(x, y, z, nx, ny, nz, 1, collarRidge, 0.42 + t * 0.45);
    }
  }
  ico.dispose();

  return {
    positions,
    normals,
    rands,
    parts,
    shades,
    minFeatureX: Number.isFinite(minFeatureX) ? minFeatureX : -1.2,
    maxFeatureX: Number.isFinite(maxFeatureX) ? maxFeatureX : 1.2,
  };
}

export interface HeroMetricsProps {
  protocolVersion: number;
  contractCount: number;
  totalTvlFormatted: string;
  activeRootText: string;
  vkShort: string;
  loadingOnChain: boolean;
}

export function ZekCapPointCloudHero({ metrics }: { metrics: HeroMetricsProps }) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [phase, setPhase] = useState<"loading" | "ready">("loading");
  const [progress, setProgress] = useState(0);
  const [webglFailed, setWebglFailed] = useState(false);

  useEffect(() => {
    const container = stageRef.current;
    if (!container) return;

    const reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: false,
        powerPreference: "high-performance",
        alpha: false,
      });
    } catch {
      setWebglFailed(true);
      setProgress(1);
      setPhase("ready");
      return;
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    renderer.setPixelRatio(dpr);
    renderer.setClearColor(0x090a0c, 1);
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    renderer.domElement.style.display = "block";
    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
    const target = new THREE.Vector3(0, -0.15, 0);

    const bustData = buildZekCapPointCloudBuffers();
    const bustGeo = new THREE.BufferGeometry();
    bustGeo.setAttribute("position", new THREE.BufferAttribute(bustData.positions, 3));
    bustGeo.setAttribute("aNormal", new THREE.BufferAttribute(bustData.normals, 3));
    bustGeo.setAttribute("aRand", new THREE.BufferAttribute(bustData.rands, 1));
    bustGeo.setAttribute("aPart", new THREE.BufferAttribute(bustData.parts, 1));
    bustGeo.setAttribute("aShade", new THREE.BufferAttribute(bustData.shades, 2));

    const bustUniforms = {
      uTime: { value: 0 },
      uAssemble: { value: reducedMotion ? 1 : 0 },
      uSize: { value: 26 * dpr },
      uGlint: { value: -9 },
      uShine: { value: 99 },
      uHead: { value: new THREE.Vector2(0, 0) },
      uLight: { value: new THREE.Vector3(-1.4, 1.2, 1.6) },
      uRingCenter: { value: new THREE.Vector2(0, -0.15) },
      uRingRadius: { value: 0.4 },
      uInk: { value: new THREE.Color("#c9d4b8") },
      uBlue: { value: new THREE.Color("#7fa8a3") },
      uCream: { value: new THREE.Color("#f0e5c8") },
      uViolet: { value: new THREE.Color("#a78bfa") },
    };

    const bustMat = new THREE.ShaderMaterial({
      vertexShader: BUST_VERTEX_SHADER,
      fragmentShader: BUST_FRAGMENT_SHADER,
      uniforms: bustUniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const bustPoints = new THREE.Points(bustGeo, bustMat);
    bustPoints.frustumCulled = false;
    scene.add(bustPoints);

    // 2. Cursor light sprite
    const lightGeo = new THREE.BufferGeometry();
    const lightPos = new Float32Array([-1.4, 1.2, 2.6]);
    lightGeo.setAttribute("position", new THREE.BufferAttribute(lightPos, 3));
    const lightUniforms = {
      uSize: { value: 240 * dpr },
      uOn: { value: reducedMotion ? 1 : 0 },
      uCream: { value: new THREE.Color("#f0e5c8") },
    };
    const lightMat = new THREE.ShaderMaterial({
      vertexShader: LIGHT_VERTEX_SHADER,
      fragmentShader: LIGHT_FRAGMENT_SHADER,
      uniforms: lightUniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const lightSprite = new THREE.Points(lightGeo, lightMat);
    lightSprite.frustumCulled = false;
    scene.add(lightSprite);

    // 3. Ambient rising dust
    const dustRng = mulberry32(0x44555354);
    const dustPos = new Float32Array(DUST_COUNT * 3);
    const dustRand = new Float32Array(DUST_COUNT);
    for (let i = 0; i < DUST_COUNT; i++) {
      dustPos[i * 3] = (dustRng() * 2 - 1) * 9;
      dustPos[i * 3 + 1] = (dustRng() * 2 - 1) * 6;
      dustPos[i * 3 + 2] = -6 + dustRng() * 8;
      dustRand[i] = dustRng();
    }
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute("position", new THREE.BufferAttribute(dustPos, 3));
    dustGeo.setAttribute("aRand", new THREE.BufferAttribute(dustRand, 1));
    const dustUniforms = {
      uTime: { value: 0 },
      uSize: { value: 22 * dpr },
      uOn: { value: reducedMotion ? 1 : 0 },
      uInk: { value: new THREE.Color("#c9d4b8") },
    };
    const dustMat = new THREE.ShaderMaterial({
      vertexShader: DUST_VERTEX_SHADER,
      fragmentShader: DUST_FRAGMENT_SHADER,
      uniforms: dustUniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const dustPoints = new THREE.Points(dustGeo, dustMat);
    dustPoints.frustumCulled = false;
    scene.add(dustPoints);

    const updateSize = () => {
      const w = Math.max(container.clientWidth, 1);
      const h = Math.max(container.clientHeight, 1);
      const aspect = w / h;
      const tanHalf = Math.tan((15 * Math.PI) / 180);
      const dist = Math.max(2.35 / tanHalf, 1.7 / (tanHalf * aspect));
      camera.aspect = aspect;
      camera.position.set(0, -0.15, dist);
      camera.lookAt(target);
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);

      const worldPerPx = (2 * dist * tanHalf) / h;
      bustUniforms.uRingRadius.value = RING_RADIUS_PX * worldPerPx;
    };
    updateSize();

    const ro = new ResizeObserver(updateSize);
    ro.observe(container);

    // Pointer tracking projected onto plane z = 2.6
    let hasPointer = false;
    let lastPointerTime = 0;
    const ndc = new THREE.Vector2();
    const raycaster = new THREE.Raycaster();
    const lightPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -2.6);
    const rayHit = new THREE.Vector3();
    const targetLight = new THREE.Vector3(-1.4, 1.2, 2.6);
    const currentLight = new THREE.Vector3(-1.4, 1.2, 2.6);
    const targetHead = new THREE.Vector2(0, 0);
    const currentHead = new THREE.Vector2(0, 0);

    const onPointerMove = (e: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      ndc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      ndc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(ndc, camera);
      if (raycaster.ray.intersectPlane(lightPlane, rayHit)) {
        targetLight.copy(rayHit);
      }
      targetHead.set(0.5 * ndc.x, 0.18 * ndc.y);
      hasPointer = true;
      lastPointerTime = performance.now();
    };
    const onPointerLeave = () => {
      hasPointer = false;
    };

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerdown", onPointerMove, { passive: true });
    window.addEventListener("pointerleave", onPointerLeave, { passive: true });

    let rafId = 0;
    let disposed = false;
    let simStartMs = 0;
    let prevMs = 0;
    let glintCycleStart = 4.6;
    let phaseFlipped = reducedMotion;

    const renderLoop = (nowMs: number) => {
      if (disposed) return;
      if (simStartMs === 0) {
        simStartMs = nowMs;
        prevMs = nowMs;
      }
      const dt = Math.min(0.05, Math.max(0.001, (nowMs - prevMs) / 1000));
      prevMs = nowMs;
      const t = (nowMs - simStartMs) / 1000;

      if (reducedMotion) {
        bustUniforms.uTime.value = 0;
        bustUniforms.uAssemble.value = 1;
        bustUniforms.uShine.value = 99;
        bustUniforms.uGlint.value = -9;
        bustUniforms.uHead.value.set(0, 0);
        renderer.render(scene, camera);
        return;
      }

      bustUniforms.uTime.value = t;
      dustUniforms.uTime.value = t;

      const assemble = Math.min(1, t / 2.6);
      bustUniforms.uAssemble.value = assemble;

      if (!phaseFlipped && assemble > 0.55) {
        phaseFlipped = true;
        setPhase("ready");
      }

      const lEase = 1 - Math.exp(-dt * 4);
      lightUniforms.uOn.value += (Math.min(1, 1.6 * assemble) - lightUniforms.uOn.value) * lEase;
      const dEase = 1 - Math.exp(-dt * 0.8);
      dustUniforms.uOn.value += (1 - dustUniforms.uOn.value) * dEase;

      // Single diagonal shine pass t = 2.34 -> 4.54
      if (t >= 2.34 && t <= 4.54) {
        const s = (t - 2.34) / 2.2;
        bustUniforms.uShine.value = 2.8 - (1 - (1 - s) * (1 - s)) * 7.4;
      } else {
        bustUniforms.uShine.value = 99;
      }

      // Periodic 0.9s glint across core + orbital Market A/B rings every 4.2s
      if (t >= glintCycleStart) {
        const gs = (t - glintCycleStart) / 0.9;
        if (gs <= 1) {
          const spanStart = bustData.minFeatureX - 0.15;
          const spanEnd = bustData.maxFeatureX + 0.15;
          bustUniforms.uGlint.value = spanStart + (spanEnd - spanStart) * gs;
        } else {
          bustUniforms.uGlint.value = -9;
          glintCycleStart += 4.2;
        }
      }

      const pointerStale = !hasPointer || nowMs - lastPointerTime > 2500;
      if (pointerStale) {
        targetLight.set(1.9 * Math.sin(0.45 * t), 0.5 + 0.8 * Math.cos(0.33 * t), 2.6);
        targetHead.set(0.35 * Math.sin(0.45 * t), 0.12 * Math.cos(0.33 * t));
        const idleL = 1 - Math.exp(-dt * 1.5);
        currentLight.lerp(targetLight, idleL);
        currentHead.lerp(targetHead, idleL);
      } else {
        currentLight.lerp(targetLight, 1 - Math.exp(-dt * 5));
        currentHead.lerp(targetHead, 1 - Math.exp(-dt * 3));
      }

      bustUniforms.uLight.value.copy(currentLight);
      bustUniforms.uHead.value.set(currentHead.x, -currentHead.y);
      lightPos[0] = currentLight.x;
      lightPos[1] = currentLight.y;
      lightPos[2] = currentLight.z;
      (lightGeo.getAttribute("position") as THREE.BufferAttribute).needsUpdate = true;

      renderer.render(scene, camera);
      rafId = requestAnimationFrame(renderLoop);
    };

    if (reducedMotion) {
      setProgress(1);
      setPhase("ready");
      rafId = requestAnimationFrame(renderLoop);
    } else {
      // Smooth loader ramp showing synthesis -> GPU upload before releasing ring dots
      const steps = [0.24, 0.56, 0.86, 1.0];
      let idx = 0;
      const tickLoader = () => {
        if (disposed) return;
        const p = steps[idx++];
        setProgress(p);
        if (idx < steps.length) {
          window.setTimeout(tickLoader, 75);
        } else {
          window.setTimeout(() => {
            if (!disposed) rafId = requestAnimationFrame(renderLoop);
          }, 260);
        }
      };
      // Render initial ring frame before burst
      renderer.render(scene, camera);
      tickLoader();
    }

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      ro.disconnect();
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerdown", onPointerMove);
      window.removeEventListener("pointerleave", onPointerLeave);
      bustGeo.dispose();
      bustMat.dispose();
      lightGeo.dispose();
      lightMat.dispose();
      dustGeo.dispose();
      dustMat.dispose();
      renderer.dispose();
    };
  }, []);

  const ringCircles = Array.from({ length: RING_COUNT }, (_, i) => {
    const angle = (i / RING_COUNT) * Math.PI * 2 - Math.PI / 2;
    const cx = (RING_RADIUS_PX * Math.cos(angle)).toFixed(2);
    const cy = (RING_RADIUS_PX * Math.sin(angle)).toFixed(2);
    const lit = i / RING_COUNT < progress;
    return { i, cx, cy, lit };
  });

  const roundedPct = String(Math.round(progress * 100)).padStart(3, "0");

  return (
    <section
      data-phase={phase}
      className="zekcap-grain relative w-full min-h-[calc(100svh-4rem)] flex flex-col justify-between overflow-hidden bg-[#090a0c] border-b border-zinc-800/80 select-none"
    >
      {/* Interactive Three.js 66,000-Dot Canvas Stage */}
      <div
        ref={stageRef}
        aria-hidden="true"
        className={`absolute inset-0 z-0 ${
          webglFailed
            ? "bg-radial from-violet-950/35 via-[#090a0c] to-[#090a0c]"
            : ""
        }`}
      />

      {/* Subtle radial edge vignette keeping center WebGL crystal open while protecting side text contrast */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-[2] bg-gradient-to-t from-[#090a0c] via-transparent to-[#090a0c]/55"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-[2] bg-gradient-to-r from-[#090a0c]/90 via-[#090a0c]/20 to-[#090a0c]/85"
      />

      {/* 96-Dot Ring Loader synced with point synthesis */}
      <div
        role="progressbar"
        aria-label="Loading the 66,000 WebGL dots"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(progress * 100)}
        className={`pointer-events-none absolute inset-0 z-[6] grid place-items-center transition-opacity duration-500 delay-150 ${
          phase === "ready" ? "opacity-0" : "opacity-100"
        }`}
      >
        <div className="relative w-[220px] h-[220px]">
          <svg
            viewBox="-110 -110 220 220"
            className="w-full h-full overflow-visible"
            aria-hidden="true"
          >
            {ringCircles.map((c) => (
              <circle
                key={c.i}
                cx={c.cx}
                cy={c.cy}
                r={c.lit ? 2.2 : 1.6}
                fill={c.lit ? "#f0e5c8" : "rgba(240, 229, 200, 0.18)"}
                style={{ transition: "fill 0.25s ease, r 0.25s ease" }}
              />
            ))}
          </svg>
          <span
            className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-[60%] font-mono text-[34px] tracking-[0.02em] tabular-nums text-[#f0e5c8]"
          >
            {roundedPct}
          </span>
          <span
            className="absolute top-1/2 left-1/2 -translate-x-1/2 translate-y-[26px] font-mono text-[11px] uppercase tracking-[0.12em] text-[#f0e5c8]/50 whitespace-nowrap"
          >
            66,000 dots
          </span>
        </div>
      </div>

      {/* Top Editorial Frame inside Hero */}
      <div className="relative z-10 max-w-7xl w-full mx-auto px-4 sm:px-6 pt-6 sm:pt-9 flex flex-wrap items-center justify-between gap-3">
        <div
          className={`transition-all duration-[900ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
            phase === "ready" ? "opacity-90 translate-y-0" : "opacity-0 translate-y-2.5"
          }`}
        >
          <span className="font-serif italic text-2xl sm:text-[28px] tracking-tight text-[#f0e5c8]">
            ZekCap.
          </span>
          <span className="ml-2.5 font-mono text-[11px] uppercase tracking-[0.12em] text-[#7f8a6a]">
            ZK Credit Architecture
          </span>
        </div>

        <div
          className={`inline-flex flex-wrap items-center gap-2 rounded-full border border-[#c9d4b8]/20 bg-[#090a0c]/80 backdrop-blur-md px-3 py-1.5 font-mono text-[11px] text-[#c9d4b8] transition-all duration-[900ms] delay-100 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            phase === "ready" ? "opacity-100 translate-y-0" : "opacity-0 translate-y-2.5"
          }`}
        >
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
          <span>Testnet P{metrics.protocolVersion}</span>
          <span className="text-zinc-600">•</span>
          <span>{metrics.contractCount} Contracts</span>
          <span className="text-zinc-600">•</span>
          <span>9,351 R1CS</span>
        </div>
      </div>

      {/* Perimeter Editorial Copy: keeps center WebGL sculpture unobstructed on desktop & mobile */}
      <div className="relative z-10 max-w-7xl w-full mx-auto px-4 sm:px-6 py-4 sm:py-8 flex-1 flex flex-col justify-between lg:flex-row lg:items-center gap-6 pointer-events-none">
        <div
          className={`pointer-events-auto lg:max-w-[430px] space-y-4 rounded-2xl lg:rounded-none bg-[#090a0c]/55 lg:bg-transparent backdrop-blur-[2px] lg:backdrop-blur-none p-3 sm:p-0 transition-all duration-[900ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
            phase === "ready" ? "opacity-100 translate-y-0" : "opacity-0 translate-y-2.5"
          }`}
        >
          <h1 className="text-2xl sm:text-4xl lg:text-[42px] font-normal tracking-[-0.02em] text-[#f0e5c8] leading-[1.08]">
            Private Zero-Knowledge Credit,{" "}
            <span className="font-serif italic text-[#7fa8a3] font-normal">
              verified across every market.
            </span>
          </h1>

          <p className="text-xs sm:text-sm text-zinc-300/90 leading-relaxed">
            Borrowers prove income, DTI, and assets in a local Web Worker via{" "}
            <code className="font-mono text-[#c9d4b8]">CreditAuthorizationV1</code> — while one{" "}
            <code className="font-mono text-violet-300">CreditController</code> enforces shared
            exposure limits on Soroban.
          </p>

          <div className="flex flex-wrap gap-2.5 pt-1">
            <Link
              href="/borrow"
              className="inline-flex items-center gap-2 rounded-lg bg-violet-600 hover:bg-violet-500 px-3.5 py-2 text-xs sm:text-sm font-medium text-white shadow-lg shadow-violet-950/50 transition-colors whitespace-nowrap"
            >
              <span>Prove &amp; Borrow ZUSD</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
            <Link
              href="/passport"
              className="inline-flex items-center gap-2 rounded-lg border border-[#c9d4b8]/25 bg-[#090a0c]/85 backdrop-blur-md hover:border-[#f0e5c8]/50 px-3.5 py-2 text-xs sm:text-sm font-medium text-[#f0e5c8] transition-colors whitespace-nowrap"
            >
              <Lock className="h-3.5 w-3.5 text-[#7fa8a3]" />
              <span>ZK Passport</span>
            </Link>
            <Link
              href="/security-lab"
              className="inline-flex items-center gap-2 rounded-lg border border-zinc-800 bg-[#090a0c]/85 backdrop-blur-md hover:border-zinc-700 px-3.5 py-2 text-xs sm:text-sm font-medium text-zinc-200 transition-colors whitespace-nowrap"
            >
              <ShieldAlert className="h-3.5 w-3.5 text-rose-400" />
              <span>Security Lab</span>
            </Link>
          </div>
        </div>

        {/* Mobile spacer keeps center 3D visor visible cleanly between top copy and bottom specs */}
        <div className="h-28 lg:hidden" aria-hidden="true" />

        <div
          className={`pointer-events-auto lg:max-w-[290px] lg:text-right space-y-2 rounded-xl lg:rounded-none bg-[#090a0c]/60 lg:bg-transparent backdrop-blur-[2px] lg:backdrop-blur-none p-3 sm:p-0 transition-all duration-[900ms] delay-150 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            phase === "ready" ? "opacity-100 translate-y-0" : "opacity-0 translate-y-2.5"
          }`}
        >
          <div className="font-serif italic text-lg sm:text-2xl text-[#f0e5c8]">
            Proves solvency without exposure
          </div>
          <div className="font-mono text-[11px] sm:text-xs text-[#7f8a6a] space-y-1">
            <div>
              Live Testnet NAV:{" "}
              <span className="text-[#c9d4b8] tabular-nums">
                {metrics.loadingOnChain ? "Syncing..." : metrics.totalTvlFormatted}
              </span>
            </div>
            <div>
              Root: <span className="text-[#c9d4b8]">{metrics.activeRootText}</span>
            </div>
            <div>
              VK: <span className="text-[#c9d4b8]">{metrics.vkShort}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Interactive Hint & Floating Architecture Pill */}
      <div className="relative z-10 max-w-7xl w-full mx-auto px-4 sm:px-6 pb-5 flex flex-wrap items-center justify-between gap-3">
        <Link
          href="/protocol"
          className="zekcap-pill-enter inline-flex items-center gap-2 rounded-md bg-white hover:bg-zinc-100 text-[#111] font-mono text-[11px] sm:text-xs tracking-[0.04em] px-3 py-2 shadow-[0_0_0_1px_rgba(17,17,17,0.1),0_10px_24px_-12px_rgba(0,0,0,0.45)] transition-colors whitespace-nowrap"
        >
          <span>Caatinga &amp; 66k Architecture →</span>
        </Link>

        <div
          className={`hidden sm:flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.12em] text-[#f0e5c8]/45 transition-all duration-[900ms] delay-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            phase === "ready" ? "opacity-100 translate-y-0" : "opacity-0 translate-y-2.5"
          }`}
        >
          <span>Move light across the vault</span>
          <span>•</span>
          <a
            href="#live-markets"
            className="inline-flex items-center gap-1 text-[#c9d4b8]/75 hover:text-[#f0e5c8] transition-colors"
          >
            <span>Live Pools</span>
            <ArrowDown className="h-3 w-3" />
          </a>
        </div>
      </div>
    </section>
  );
}
