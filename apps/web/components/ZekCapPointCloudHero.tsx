"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import * as THREE from "three";
import { ArrowDown, ArrowRight, Lock, ShieldAlert } from "lucide-react";

const TOTAL_DOTS = 66_000;
const DUST_COUNT = 900;
const RING_COUNT = 96;
const RING_RADIUS_PX = 92;

const SCULPT_VERTEX_SHADER = `
attribute vec3 aNormal;
attribute float aRand;
attribute float aPart;
attribute vec2 aShade; // .x = ridge (-1..1), .y = (part >= 1.5 ? curveParam (0..1) : thin)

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

  // Outer armillary rings & core respond with slight parallax depth
  float parallax = aPart > 2.5 ? 0.55 : 1.0;
  float slowSpin = uTime * (aPart > 2.5 ? -0.05 : 0.08);
  mat3 m = rotY(uHead.x * 0.58 * parallax + slowSpin) * rotX(uHead.y * 0.42 * parallax);

  vec3 pivot = vec3(0.0, -0.10, 0.0);
  vec3 homePos = m * (position - pivot) + pivot;
  vec3 homeNorm = normalize(m * aNormal + vec3(0.0, 0.0, 1e-5));

  // Subtle normal harmonic breath on the braided knot
  float breathAmp = aPart < 2.5 ? 0.006 : 0.002;
  vec3 breathed = homePos + homeNorm * sin(uTime * 1.4 + aRand * 60.0) * breathAmp;

  // Ring-to-sculpture assembly entrance
  float t = clamp((uAssemble - aRand * 0.45) / 0.55, 0.0, 1.0);
  float e = t < 0.5 ? 4.0 * t * t * t : 1.0 - pow(-2.0 * t + 2.0, 3.0) * 0.5;

  float angle = aRand * 6.2831853 - 1.5707963;
  float ringR = uRingRadius * (1.0 + (r2 - 0.5) * 0.05);
  vec3 ringStart = vec3(
    uRingCenter.x + cos(angle) * ringR,
    uRingCenter.y - sin(angle) * ringR,
    0.0
  );

  vec3 arcOffset = vec3(
    sin(aRand * 40.0 + uTime * 0.3),
    cos(aRand * 31.0),
    0.85 + r2 * 1.25
  ) * sin(e * 3.14159265) * 0.42;

  vec3 worldPos = mix(ringStart, breathed, e) + arcOffset;

  // Cursor point light + sculptural top-left key + Fresnel rim
  vec3 toLight = uLight - worldPos;
  float d2 = dot(toLight, toLight);
  vec3 lDir = normalize(toLight + vec3(0.0, 0.0, 1e-5));
  float lit = max(dot(homeNorm, lDir), 0.0) / (1.0 + d2 * 0.28);

  vec3 keyDir = normalize(vec3(-0.55, 0.65, 0.72));
  float key = max(dot(homeNorm, keyDir), 0.0);

  vec3 viewNorm = normalize(normalMatrix * homeNorm + vec3(0.0, 0.0, 1e-5));
  float facing = viewNorm.z;
  float rim = pow(clamp(1.0 - abs(facing), 0.0, 1.0), 2.6);

  float b = 0.24 + key * 0.34 + lit * 1.65 + rim * 0.22;
  b *= mix(0.42, 1.0, smoothstep(-0.35, 0.35, facing));

  float ridge = aShade.x;
  b *= ridge > 0.0 ? (1.0 + ridge * 0.75) : (1.0 + ridge * 0.45);
  b *= 0.75 + r2 * 0.45;

  // Glint sweeps parametrically around the torus strands + telemetry rings
  float glint = 0.0;
  if (uGlint >= 0.0) {
    float cyc = abs(aShade.y - uGlint);
    cyc = min(cyc, 1.0 - cyc);
    glint = smoothstep(0.09, 0.0, cyc);
    b += glint * (aPart > 1.5 ? 1.45 : 1.05);
  }

  if (aPart > 2.5) {
    b *= 0.88;
  }

  float band = homePos.y - homePos.x * 0.55 - uShine;
  float shine = exp(-band * band * 4.5);
  b += shine * 1.25;

  vec4 mv = modelViewMatrix * vec4(worldPos, 1.0);
  float depth = max(0.35, -mv.z);
  gl_Position = projectionMatrix * mv;

  float baseScale = aPart > 2.5 ? 0.78 : (0.48 + r2 * r2 * 1.15);
  gl_PointSize = max(1.0, uSize * baseScale * (1.0 + shine * 0.5 + glint * 0.35) / depth);

  vBright = b;
  vAlpha = mix(0.75, 1.0, e);
  vPart = aPart;
  vGlint = glint;
  vShine = shine;
}
`;

const SCULPT_FRAGMENT_SHADER = `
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
  col = mix(col, uCream, clamp(vShine * 0.65, 0.0, 1.0));

  if (abs(vPart - 2.0) < 0.2) {
    // Inner complementary cryptographic braid
    col = mix(col, uViolet, 0.42);
    col = mix(col, uBlue, 0.32);
  } else if (vPart > 2.5) {
    // Precision armillary rings & signal nodes
    col = mix(col, uBlue, 0.55);
  }

  // Parametric ZK proof verification glint wave
  vec3 pulseCol = mix(uBlue, uViolet, 0.48);
  col = mix(col, pulseCol, clamp(vGlint * 0.85, 0.0, 1.0));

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

/** Exact Frenet-Serret / Bishop sampling along a sculpted (p, q) torus knot curve. */
function evalTorusKnot(u: number, p: number, q: number, majorR: number, minorR: number, zScale: number) {
  const cu = Math.cos(u * q);
  const su = Math.sin(u * q);
  const cp = Math.cos(u * p);
  const sp = Math.sin(u * p);
  const r = majorR + minorR * cu;
  return new THREE.Vector3(r * cp, r * sp, minorR * su * zScale);
}

function buildZekCapTorusKnotBuffers() {
  const positions = new Float32Array(TOTAL_DOTS * 3);
  const normals = new Float32Array(TOTAL_DOTS * 3);
  const rands = new Float32Array(TOTAL_DOTS);
  const parts = new Float32Array(TOTAL_DOTS);
  const shades = new Float32Array(TOTAL_DOTS * 2);

  const rng = mulberry32(0x5a454b43);
  let ptr = 0;

  const pushDot = (
    x: number,
    y: number,
    z: number,
    nx: number,
    ny: number,
    nz: number,
    part: number,
    ridge: number,
    param: number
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
    shades[i2 + 1] = ((param % 1) + 1) % 1;
    ptr++;
  };

  const centerOffsetY = -0.10;
  const centerVec = new THREE.Vector3();
  const nextVec = new THREE.Vector3();
  const prevVec = new THREE.Vector3();
  const tangent = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const binormal = new THREE.Vector3();

  // Helper to populate a sculpted fluted torus knot strand
  const emitKnot = (
    count: number,
    p: number,
    q: number,
    majorR: number,
    minorR: number,
    zScale: number,
    tubeR: number,
    fluteCount: number,
    partId: number,
    tiltEuler: THREE.Euler
  ) => {
    const tiltMat = new THREE.Matrix4().makeRotationFromEuler(tiltEuler);
    const pt = new THREE.Vector3();
    const nm = new THREE.Vector3();
    const eps = 0.002;

    for (let i = 0; i < count; i++) {
      const param = i / count + (rng() - 0.5) * (1 / count);
      const u = param * Math.PI * 2;
      // Bias slightly onto 8 crisp longitudinal strands so highlights & shadow depth read clearly
      const vBase = rng() < 0.35
        ? ((Math.floor(rng() * fluteCount) / fluteCount) * Math.PI * 2 + (rng() - 0.5) * 0.06)
        : rng() * Math.PI * 2;

      centerVec.copy(evalTorusKnot(u, p, q, majorR, minorR, zScale));
      nextVec.copy(evalTorusKnot(u + eps, p, q, majorR, minorR, zScale));
      prevVec.copy(evalTorusKnot(u - eps, p, q, majorR, minorR, zScale));

      tangent.subVectors(nextVec, prevVec).normalize();
      normal.copy(centerVec).normalize();
      binormal.crossVectors(tangent, normal).normalize();
      normal.crossVectors(binormal, tangent).normalize();

      const flute = Math.cos(vBase * fluteCount);
      const localR = tubeR * (1 + flute * 0.085);
      const cv = Math.cos(vBase);
      const sv = Math.sin(vBase);

      nm.set(
        normal.x * cv + binormal.x * sv,
        normal.y * cv + binormal.y * sv,
        normal.z * cv + binormal.z * sv
      ).normalize();

      pt.copy(centerVec).addScaledVector(nm, localR);
      pt.applyMatrix4(tiltMat);
      nm.applyMatrix4(tiltMat).normalize();

      pushDot(
        pt.x,
        pt.y + centerOffsetY,
        pt.z,
        nm.x,
        nm.y,
        nm.z,
        partId,
        flute * 0.85,
        param
      );
    }
  };

  // Part 1 (44,000 dots): Sculpted fluted (2, 3) BN254 Pairing Trefoil Braid
  emitKnot(
    44_000,
    2,
    3,
    0.58,
    0.25,
    1.35,
    0.155,
    8,
    1,
    new THREE.Euler(0.38, 0.22, 0.12)
  );

  // Part 2 (10,000 dots): Inner counter-braided Merkle filament running through the knot axis
  emitKnot(
    10_000,
    3,
    5,
    0.42,
    0.15,
    1.15,
    0.048,
    6,
    2,
    new THREE.Euler(-0.32, 0.45, -0.18)
  );

  // Part 3 (remaining 12,000 dots): 2 Armillary Calibration Rings + 11 Public Signal Tick Anchors + Dual Market Nodes
  const ringConfigs = [
    { radius: 1.08, tube: 0.012, rot: new THREE.Euler(1.12, 0.34, 0.15), dots: 5_000 },
    { radius: 1.24, tube: 0.010, rot: new THREE.Euler(-0.78, 0.52, -0.25), dots: 4_800 },
  ];

  const ptR = new THREE.Vector3();
  const nmR = new THREE.Vector3();

  for (const cfg of ringConfigs) {
    const mat = new THREE.Matrix4().makeRotationFromEuler(cfg.rot);
    for (let i = 0; i < cfg.dots; i++) {
      const isTick = i < Math.floor(cfg.dots * 0.18);
      let param: number;
      let r: number;
      if (isTick) {
        // 36 precision graduation tick marks around the calibration ring
        const tickIdx = Math.floor(rng() * 36);
        param = tickIdx / 36 + (rng() - 0.5) * 0.0015;
        r = cfg.radius + (rng() - 0.5) * 0.055;
      } else {
        param = rng();
        r = cfg.radius + (rng() - 0.5) * cfg.tube * 2;
      }
      const ang = param * Math.PI * 2;
      const zJit = (rng() - 0.5) * cfg.tube;
      ptR.set(Math.cos(ang) * r, Math.sin(ang) * r, zJit).applyMatrix4(mat);
      nmR.set(Math.cos(ang), Math.sin(ang), 0.35).normalize().applyMatrix4(mat);
      pushDot(ptR.x, ptR.y + centerOffsetY, ptR.z, nmR.x, nmR.y, nmR.z, 3, isTick ? 0.9 : 0.3, param);
    }
  }

  // Twin Octahedral Market A & Market B Node Satellites + 11 Public-Signal Anchors
  const octGeo = new THREE.OctahedronGeometry(0.115, 0);
  const octPos = octGeo.getAttribute("position");
  const octTris = Math.floor(octPos.count / 3);
  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const triN = new THREE.Vector3();

  const remaining = TOTAL_DOTS - ptr;
  const matA = new THREE.Matrix4().makeRotationFromEuler(ringConfigs[1].rot);

  for (let i = 0; i < remaining; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const ti = Math.floor(rng() * octTris) * 3;
    vA.fromBufferAttribute(octPos, ti);
    vB.fromBufferAttribute(octPos, ti + 1);
    vC.fromBufferAttribute(octPos, ti + 2);

    let u = rng();
    let v = rng();
    if (u + v > 1) {
      u = 1 - u;
      v = 1 - v;
    }
    const w = 1 - u - v;
    const isEdge = Math.min(u, v, w) < 0.06;

    const anchorAng = side === -1 ? Math.PI * 1.15 : Math.PI * 0.15;
    const anchor = new THREE.Vector3(
      Math.cos(anchorAng) * ringConfigs[1].radius,
      Math.sin(anchorAng) * ringConfigs[1].radius,
      0
    ).applyMatrix4(matA);

    const lx = vA.x * u + vB.x * v + vC.x * w;
    const ly = vA.y * u + vB.y * v + vC.y * w;
    const lz = vA.z * u + vB.z * v + vC.z * w;

    e1.subVectors(vB, vA);
    e2.subVectors(vC, vA);
    triN.crossVectors(e1, e2).normalize();

    pushDot(
      anchor.x + lx,
      anchor.y + ly + centerOffsetY,
      anchor.z + lz,
      triN.x,
      triN.y,
      triN.z,
      2,
      isEdge ? 0.95 : 0.15,
      side === -1 ? 0.25 : 0.75
    );
  }
  octGeo.dispose();

  return { positions, normals, rands, parts, shades };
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
    const target = new THREE.Vector3(0, -0.10, 0);

    const sculptData = buildZekCapTorusKnotBuffers();
    const sculptGeo = new THREE.BufferGeometry();
    sculptGeo.setAttribute("position", new THREE.BufferAttribute(sculptData.positions, 3));
    sculptGeo.setAttribute("aNormal", new THREE.BufferAttribute(sculptData.normals, 3));
    sculptGeo.setAttribute("aRand", new THREE.BufferAttribute(sculptData.rands, 1));
    sculptGeo.setAttribute("aPart", new THREE.BufferAttribute(sculptData.parts, 1));
    sculptGeo.setAttribute("aShade", new THREE.BufferAttribute(sculptData.shades, 2));

    const sculptUniforms = {
      uTime: { value: 0 },
      uAssemble: { value: reducedMotion ? 1 : 0 },
      uSize: { value: 24 * dpr },
      uGlint: { value: -9 },
      uShine: { value: 99 },
      uHead: { value: new THREE.Vector2(0, 0) },
      uLight: { value: new THREE.Vector3(-1.4, 1.2, 1.8) },
      uRingCenter: { value: new THREE.Vector2(0, -0.10) },
      uRingRadius: { value: 0.4 },
      uInk: { value: new THREE.Color("#c9d4b8") },
      uBlue: { value: new THREE.Color("#7fa8a3") },
      uCream: { value: new THREE.Color("#f0e5c8") },
      uViolet: { value: new THREE.Color("#a78bfa") },
    };

    const sculptMat = new THREE.ShaderMaterial({
      vertexShader: SCULPT_VERTEX_SHADER,
      fragmentShader: SCULPT_FRAGMENT_SHADER,
      uniforms: sculptUniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const sculptPoints = new THREE.Points(sculptGeo, sculptMat);
    sculptPoints.frustumCulled = false;
    scene.add(sculptPoints);

    // Cursor light halo
    const lightGeo = new THREE.BufferGeometry();
    const lightPos = new Float32Array([-1.4, 1.2, 2.6]);
    lightGeo.setAttribute("position", new THREE.BufferAttribute(lightPos, 3));
    const lightUniforms = {
      uSize: { value: 220 * dpr },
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

    // Ambient upward dust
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
      uSize: { value: 20 * dpr },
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
      const dist = Math.max(2.35 / tanHalf, 1.9 / (tanHalf * aspect));
      camera.aspect = aspect;
      camera.position.set(0, -0.10, dist);
      camera.lookAt(target);
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);

      const worldPerPx = (2 * dist * tanHalf) / h;
      sculptUniforms.uRingRadius.value = RING_RADIUS_PX * worldPerPx;
    };
    updateSize();

    const ro = new ResizeObserver(updateSize);
    ro.observe(container);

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
      targetHead.set(0.5 * ndc.x, 0.22 * ndc.y);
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
    let glintCycleStart = 4.0;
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
        sculptUniforms.uTime.value = 0;
        sculptUniforms.uAssemble.value = 1;
        sculptUniforms.uShine.value = 99;
        sculptUniforms.uGlint.value = -9;
        sculptUniforms.uHead.value.set(0, 0);
        renderer.render(scene, camera);
        return;
      }

      sculptUniforms.uTime.value = t;
      dustUniforms.uTime.value = t;

      const assemble = Math.min(1, t / 2.6);
      sculptUniforms.uAssemble.value = assemble;

      if (!phaseFlipped && assemble > 0.55) {
        phaseFlipped = true;
        setPhase("ready");
      }

      const lEase = 1 - Math.exp(-dt * 4);
      lightUniforms.uOn.value += (Math.min(1, 1.6 * assemble) - lightUniforms.uOn.value) * lEase;
      const dEase = 1 - Math.exp(-dt * 0.8);
      dustUniforms.uOn.value += (1 - dustUniforms.uOn.value) * dEase;

      // Single diagonal highlight band t = 2.34 -> 4.54
      if (t >= 2.34 && t <= 4.54) {
        const s = (t - 2.34) / 2.2;
        sculptUniforms.uShine.value = 2.6 - (1 - (1 - s) * (1 - s)) * 6.8;
      } else {
        sculptUniforms.uShine.value = 99;
      }

      // Continuous cyclic proof pulse traveling around parametric curve (0..1) over 1.3s every 4.0s
      if (t >= glintCycleStart) {
        const gs = (t - glintCycleStart) / 1.3;
        if (gs <= 1) {
          sculptUniforms.uGlint.value = gs;
        } else {
          sculptUniforms.uGlint.value = -9;
          glintCycleStart += 4.0;
        }
      }

      const pointerStale = !hasPointer || nowMs - lastPointerTime > 2500;
      if (pointerStale) {
        targetLight.set(1.8 * Math.sin(0.45 * t), 0.4 + 0.75 * Math.cos(0.33 * t), 2.6);
        targetHead.set(0.32 * Math.sin(0.45 * t), 0.14 * Math.cos(0.33 * t));
        const idleL = 1 - Math.exp(-dt * 1.5);
        currentLight.lerp(targetLight, idleL);
        currentHead.lerp(targetHead, idleL);
      } else {
        currentLight.lerp(targetLight, 1 - Math.exp(-dt * 5));
        currentHead.lerp(targetHead, 1 - Math.exp(-dt * 3));
      }

      sculptUniforms.uLight.value.copy(currentLight);
      sculptUniforms.uHead.value.set(currentHead.x, -currentHead.y);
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
      sculptGeo.dispose();
      sculptMat.dispose();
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
      <div
        ref={stageRef}
        aria-hidden="true"
        className={`absolute inset-0 z-0 ${
          webglFailed
            ? "bg-radial from-violet-950/35 via-[#090a0c] to-[#090a0c]"
            : ""
        }`}
      />

      {/* Side contrast protection keeping center 3D BN254 knot unobscured */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-[2] bg-gradient-to-t from-[#090a0c] via-transparent to-[#090a0c]/55"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-[2] bg-gradient-to-r from-[#090a0c]/92 via-[#090a0c]/15 to-[#090a0c]/88"
      />

      {/* 96-Dot Ring Loader */}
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
          <span className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-[60%] font-mono text-[34px] tracking-[0.02em] tabular-nums text-[#f0e5c8]">
            {roundedPct}
          </span>
          <span className="absolute top-1/2 left-1/2 -translate-x-1/2 translate-y-[26px] font-mono text-[11px] uppercase tracking-[0.12em] text-[#f0e5c8]/50 whitespace-nowrap">
            66,000 dots
          </span>
        </div>
      </div>

      {/* Top Editorial Bar */}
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
            BN254 ZK Credit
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

      {/* Perimeter Editorial Copy */}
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

        <div className="h-32 lg:hidden" aria-hidden="true" />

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

      {/* Bottom Interactive Hint & Pill */}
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
          <span>Move light across the pairing knot</span>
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
