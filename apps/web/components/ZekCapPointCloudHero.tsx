"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshSurfaceSampler } from "three/examples/jsm/math/MeshSurfaceSampler.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { ArrowDown, ArrowRight, ShieldCheck } from "lucide-react";
import { sha256HexSafe } from "../lib/crypto-safe";

const TOTAL_DOTS = 66_000;
const DUST_COUNT = 900;
const RING_COUNT = 96;
const RING_RADIUS_PX = 92;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS_PX;
const MODEL_URL = "/models/m1_pure_crystal.glb";
const MODEL_MANIFEST_URL = "/models/manifest.json";
const PIVOT_Y = -0.10;

const SCULPT_VERTEX_SHADER = `
attribute vec3 aNormal;
attribute float aRand;
attribute float aPart;
attribute vec2 aShade; // .x = ridge (-1..1), .y = thin (0..1)

uniform float uTime;
uniform float uAssemble;
uniform float uSize;
uniform float uGlint;
uniform float uShine;
uniform mat3 uRotMat;
uniform vec3 uLight;
uniform vec2 uRingCenter;
uniform float uRingRadius;

varying float vBright;
varying float vAlpha;
varying float vPart;
varying float vGlint;
varying float vShine;

void main() {
  float r2 = fract(sin(aRand * 91.7) * 43758.5453);

  // Guaranteed exact lockstep with Pass-1 occMesh rotation matrix
  vec3 pivot = vec3(0.0, -0.10, 0.0);

  // Subtle breathing stays tiny so occMesh Z-buffer never clips front dots
  vec3 localBreathed = position + aNormal * sin(uTime * 1.4 + aRand * 60.0) * 0.0018 + aNormal * 0.006;
  vec3 homePos = uRotMat * (localBreathed - pivot) + pivot;
  vec3 homeNorm = normalize(uRotMat * aNormal + vec3(0.0, 0.0, 1e-5));

  // Smooth ring-to-monolith assembly entrance without chaotic scatter
  float t = clamp((uAssemble - aRand * 0.30) / 0.70, 0.0, 1.0);
  float e = t < 0.5 ? 4.0 * t * t * t : 1.0 - pow(-2.0 * t + 2.0, 3.0) * 0.5;

  float angle = aRand * 6.2831853 - 1.5707963;
  float ringR = uRingRadius * (1.0 + (r2 - 0.5) * 0.03);
  vec3 ringStart = vec3(
    uRingCenter.x + cos(angle) * ringR,
    uRingCenter.y - sin(angle) * ringR,
    0.0
  );

  vec3 arcOffset = vec3(
    sin(aRand * 40.0 + uTime * 0.3),
    cos(aRand * 31.0),
    0.25 + r2 * 0.35
  ) * sin(e * 3.14159265) * 0.16;

  vec3 worldPos = mix(ringStart, homePos, e) + arcOffset;

  // Cursor point light + top-left key + Fresnel rim + facing attenuation
  vec3 toLight = uLight - worldPos;
  float d2 = dot(toLight, toLight);
  vec3 lDir = normalize(toLight + vec3(0.0, 0.0, 1e-5));
  float lit = max(dot(homeNorm, lDir), 0.0) / (1.0 + d2 * 0.22);

  vec3 keyDir = normalize(vec3(-0.52, 0.68, 0.72));
  float key = max(dot(homeNorm, keyDir), 0.0);

  vec3 viewNorm = normalize(normalMatrix * homeNorm + vec3(0.0, 0.0, 1e-5));
  float facing = viewNorm.z;
  float rim = pow(clamp(1.0 - abs(facing), 0.0, 1.0), 2.8);

  float b = 0.55 + key * 0.48 + lit * 1.85 + rim * 0.46;
  b *= mix(0.62, 1.0, smoothstep(-0.25, 0.35, facing));

  // Real hash-grid curvature shading (brighter beveled edges, recessed crevices darker)
  float ridge = aShade.x;
  float thin = aShade.y;
  b *= ridge > 0.0 ? (1.0 + ridge * 0.95) : (1.0 + ridge * 0.42);
  b += thin * (0.28 + key * 0.32);

  // Glint pulses cleanly across the central Witness core and monolith seam
  float glint = 0.0;
  if (aPart > 3.5) {
    b *= 1.55;
    glint = uGlint > -2.0 ? smoothstep(0.32, 0.0, abs(homePos.y - (uGlint * 0.4 - 0.3))) * 0.75 + 0.55 : 0.75;
    b += glint * 0.55;
  } else if (uGlint > -2.0) {
    float bandG = smoothstep(0.14, 0.0, abs((homePos.x - homePos.y * 0.25) - uGlint));
    glint = bandG * 0.78;
    b += bandG * 0.85;
  }
  b *= 0.82 + r2 * 0.52;

  // Initial diagonal shine wave across the assembled monolith
  float band = homePos.y - homePos.x * 0.55 - uShine;
  float shine = exp(-band * band * 4.5);
  b += shine * 1.35;

  vec4 mv = modelViewMatrix * vec4(worldPos, 1.0);
  float depth = max(0.35, -mv.z);
  gl_Position = projectionMatrix * mv;

  gl_PointSize = max(1.0, uSize * (0.45 + r2 * r2 * 1.15) * (1.0 + shine * 0.45) / depth);

  float introAlpha = smoothstep(0.0, 0.18, uAssemble);
  vBright = b * introAlpha;
  vAlpha = mix(0.65, 1.0, e) * introAlpha;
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
uniform float uIsLight;

varying float vBright;
varying float vAlpha;
varying float vPart;
varying float vGlint;
varying float vShine;

void main() {
  vec2 c = gl_PointCoord - 0.5;
  float r2 = dot(c, c);
  if (r2 > 0.25) discard;

  float alpha = exp(-14.5 * r2) * vAlpha;
  vec3 col = uInk;
  col = mix(col, uCream, clamp((vBright - 0.82) * 0.45 + vShine * 0.5, 0.0, 0.72));

  if (vPart > 3.5) {
    col = uIsLight > 0.5 ? uBlue : mix(uBlue, vec3(1.0), 0.32);
  }

  vec3 pulseCol = mix(uBlue, uCream, 0.35);
  col = mix(col, pulseCol, clamp(vGlint * 0.65, 0.0, 0.90));

  if (uIsLight > 0.5) {
    gl_FragColor = vec4(col * clamp(vBright * 0.9, 0.55, 1.05), alpha);
  } else {
    gl_FragColor = vec4(col * vBright * alpha, alpha);
  }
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
  gl_PointSize = max(1.2, uSize * (0.55 + aRand) / depth);
  vBright = (0.22 + aRand * 0.34) * uOn;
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

function hashCell(ix: number, iy: number, iz: number) {
  return `${ix}|${iy}|${iz}`;
}

function nextAnimationFrame(signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    return Promise.reject(new DOMException("Aborted", "AbortError"));
  }
  return new Promise((resolve, reject) => {
    const id = requestAnimationFrame(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    });
    const onAbort = () => {
      cancelAnimationFrame(id);
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

async function computeHashGridShadingAsync(
  candPos: Float32Array,
  pts: Float32Array,
  norms: Float32Array,
  signal: AbortSignal,
  onProgress: (fraction: number) => void,
  radius = 0.048
) {
  const halfCand = Math.floor(candPos.length / 6);
  const grid = new Map<string, number[]>();
  const invR = 1 / radius;
  let sliceStart = performance.now();

  for (let i = 0; i < halfCand; i++) {
    const key = hashCell(
      Math.floor(candPos[i * 3] * invR),
      Math.floor(candPos[i * 3 + 1] * invR),
      Math.floor(candPos[i * 3 + 2] * invR)
    );
    let bucket = grid.get(key);
    if (!bucket) {
      bucket = [];
      grid.set(key, bucket);
    }
    bucket.push(i);
    if ((i & 4095) === 4095 && performance.now() - sliceStart >= 10) {
      onProgress((i / halfCand) * 0.2);
      await nextAnimationFrame(signal);
      sliceStart = performance.now();
    }
  }

  const nDots = pts.length / 3;
  const rawRidge = new Float32Array(nDots);
  const counts = new Float32Array(nDots);
  const r2Max = radius * radius;
  sliceStart = performance.now();

  for (let i = 0; i < nDots; i++) {
    const px = pts[i * 3];
    const py = pts[i * 3 + 1];
    const pz = pts[i * 3 + 2];
    const nx = norms[i * 3];
    const ny = norms[i * 3 + 1];
    const nz = norms[i * 3 + 2];

    const gx = Math.floor(px * invR);
    const gy = Math.floor(py * invR);
    const gz = Math.floor(pz * invR);

    let sumDx = 0;
    let sumDy = 0;
    let sumDz = 0;
    let cnt = 0;

    for (let ox = -1; ox <= 1; ox++) {
      for (let oy = -1; oy <= 1; oy++) {
        for (let oz = -1; oz <= 1; oz++) {
          const bucket = grid.get(hashCell(gx + ox, gy + oy, gz + oz));
          if (!bucket) continue;
          for (let j = 0; j < bucket.length; j++) {
            const idx = bucket[j];
            const dx = candPos[idx * 3] - px;
            const dy = candPos[idx * 3 + 1] - py;
            const dz = candPos[idx * 3 + 2] - pz;
            const d2 = dx * dx + dy * dy + dz * dz;
            if (d2 > 1e-10 && d2 < r2Max) {
              sumDx += dx;
              sumDy += dy;
              sumDz += dz;
              cnt++;
            }
          }
        }
      }
    }

    counts[i] = cnt;
    if (cnt > 2) {
      rawRidge[i] = -((sumDx * nx + sumDy * ny + sumDz * nz) / cnt) / radius;
    }

    if ((i & 2047) === 2047 && performance.now() - sliceStart >= 10) {
      onProgress(0.2 + (i / nDots) * 0.78);
      await nextAnimationFrame(signal);
      sliceStart = performance.now();
    }
  }

  const absSorted = Float32Array.from(rawRidge, (v) => Math.abs(v)).sort();
  const p90 = Math.max(absSorted[Math.floor(absSorted.length * 0.9)] || 0.05, 0.02);
  const cntSorted = Float32Array.from(counts).sort();
  const medCnt = Math.max(cntSorted[Math.floor(cntSorted.length * 0.5)] || 8, 2);

  const shade = new Float32Array(nDots * 2);
  for (let i = 0; i < nDots; i++) {
    shade[i * 2] = Math.max(-1, Math.min(1, rawRidge[i] / p90));
    shade[i * 2 + 1] = Math.max(0, Math.min(1, 1 - counts[i] / (0.55 * medCnt)));
  }
  onProgress(1);
  return shade;
}

async function buildMonolithBuffersFromGLTFAsync(
  gltfScene: THREE.Group,
  signal: AbortSignal,
  onStageProgress: (pct: number) => void
) {
  gltfScene.updateMatrixWorld(true);
  const entries: { geom: THREE.BufferGeometry; part: number }[] = [];

  gltfScene.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh && mesh.geometry) {
      let g = mesh.geometry.clone();
      g.applyMatrix4(mesh.matrixWorld);
      if (!g.attributes.normal) g.computeVertexNormals();
      if (g.index) g = g.toNonIndexed();
      for (const attr of Object.keys(g.attributes)) {
        if (attr !== "position" && attr !== "normal") g.deleteAttribute(attr);
      }
      const part = mesh.name === "WitnessCore" ? 4.0 : 1.0;
      entries.push({ geom: g, part });
    }
  });

  const mergedTemp = mergeGeometries(
    entries.map((e) => e.geom),
    false
  );
  mergedTemp.computeBoundingBox();
  const box = mergedTemp.boundingBox!;
  const center = new THREE.Vector3();
  const size = new THREE.Vector3();
  box.getCenter(center);
  box.getSize(size);
  const maxDim = Math.max(size.x, size.y, size.z) || 1;
  const normScale = 2.75 / maxDim;

  const tOrigin = new THREE.Matrix4().makeTranslation(-center.x, -center.y, -center.z);
  const sMat = new THREE.Matrix4().makeScale(normScale, normScale, normScale);
  const poiseMat = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(0.12, -0.32, 0.0));
  const shiftMat = new THREE.Matrix4().makeTranslation(0, PIVOT_Y, 0);
  const fullMat = new THREE.Matrix4()
    .multiplyMatrices(shiftMat, poiseMat)
    .multiply(sMat)
    .multiply(tOrigin);

  for (const e of entries) {
    e.geom.applyMatrix4(fullMat);
  }
  mergedTemp.dispose();

  const occMerged = mergeGeometries(
    entries.map((e) => e.geom),
    false
  );
  // Translate occMerged around (0, 0, 0) so setting occMesh.position.set(0, PIVOT_Y, 0) mirrors shader pivot!
  occMerged.translate(0, -PIVOT_Y, 0);

  // Oversample 5x (330,000 candidates) via triangle-area-weighted MeshSurfaceSampler
  const areas = entries.map((e) => {
    const pos = e.geom.attributes.position;
    let area = 0;
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    const ab = new THREE.Vector3();
    const ac = new THREE.Vector3();
    for (let i = 0; i < pos.count; i += 3) {
      a.fromBufferAttribute(pos, i);
      b.fromBufferAttribute(pos, i + 1);
      c.fromBufferAttribute(pos, i + 2);
      ab.subVectors(b, a);
      ac.subVectors(c, a);
      area += ab.cross(ac).length() * 0.5;
    }
    return area * (e.part > 3.5 ? 2.5 : 1.0);
  });
  const totalArea = areas.reduce((acc, v) => acc + v, 0) || 1;

  const nCand = TOTAL_DOTS * 5;
  const candPos = new Float32Array(nCand * 3);
  const candNorm = new Float32Array(nCand * 3);
  const candPart = new Float32Array(nCand);
  const pTmp = new THREE.Vector3();
  const nTmp = new THREE.Vector3();
  let writeIdx = 0;

  let sliceStart = performance.now();
  for (let mIdx = 0; mIdx < entries.length; mIdx++) {
    const quota =
      mIdx === entries.length - 1
        ? nCand - writeIdx
        : Math.round((areas[mIdx] / totalArea) * nCand);
    if (quota <= 0) continue;
    const sampler = new MeshSurfaceSampler(new THREE.Mesh(entries[mIdx].geom)).build();
    for (let i = 0; i < quota && writeIdx < nCand; i++) {
      sampler.sample(pTmp, nTmp);
      nTmp.normalize();
      candPos[writeIdx * 3] = pTmp.x;
      candPos[writeIdx * 3 + 1] = pTmp.y;
      candPos[writeIdx * 3 + 2] = pTmp.z;
      candNorm[writeIdx * 3] = nTmp.x;
      candNorm[writeIdx * 3 + 1] = nTmp.y;
      candNorm[writeIdx * 3 + 2] = nTmp.z;
      candPart[writeIdx] = entries[mIdx].part;
      writeIdx++;
      if ((writeIdx & 4095) === 4095 && performance.now() - sliceStart >= 10) {
        onStageProgress(0.22 + (writeIdx / nCand) * 0.25);
        try {
          await nextAnimationFrame(signal);
        } catch (err) {
          for (let k = mIdx; k < entries.length; k++) entries[k].geom.dispose();
          occMerged.dispose();
          throw err;
        }
        sliceStart = performance.now();
      }
    }
    entries[mIdx].geom.dispose();
  }

  // 3D Voxel Grid uniformization (cell = 0.028 model units, 1.7x headroom)
  const cell = 0.028;
  const invCell = 1 / cell;
  const voxels = new Map<string, number[]>();
  sliceStart = performance.now();
  for (let i = 0; i < nCand; i++) {
    const key = hashCell(
      Math.floor(candPos[i * 3] * invCell),
      Math.floor(candPos[i * 3 + 1] * invCell),
      Math.floor(candPos[i * 3 + 2] * invCell)
    );
    let bucket = voxels.get(key);
    if (!bucket) {
      bucket = [];
      voxels.set(key, bucket);
    }
    bucket.push(i);
    if ((i & 4095) === 4095 && performance.now() - sliceStart >= 10) {
      onStageProgress(0.47 + (i / nCand) * 0.16);
      try {
        await nextAnimationFrame(signal);
      } catch (err) {
        occMerged.dispose();
        throw err;
      }
      sliceStart = performance.now();
    }
  }

  const bucketCounts = Array.from(voxels.values(), (b) => b.length);
  let cap = 1;
  const goal = TOTAL_DOTS * 1.7;
  for (let tryCap = 1; tryCap < 300; tryCap++) {
    let sum = 0;
    for (let i = 0; i < bucketCounts.length; i++) {
      sum += Math.min(bucketCounts[i], tryCap);
    }
    cap = tryCap;
    if (sum >= goal) break;
  }

  const pool: number[] = [];
  for (const bucket of voxels.values()) {
    const lim = Math.min(bucket.length, cap);
    for (let i = 0; i < lim; i++) pool.push(bucket[i]);
  }

  const rng = mulberry32(0x5a454b4d);
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = pool[i];
    pool[i] = pool[j];
    pool[j] = tmp;
  }

  const finalCount = Math.min(pool.length, TOTAL_DOTS);
  const positions = new Float32Array(finalCount * 3);
  const normals = new Float32Array(finalCount * 3);
  const parts = new Float32Array(finalCount);
  const rands = new Float32Array(finalCount);

  for (let i = 0; i < finalCount; i++) {
    const idx = pool[i];
    positions[i * 3] = candPos[idx * 3];
    positions[i * 3 + 1] = candPos[idx * 3 + 1];
    positions[i * 3 + 2] = candPos[idx * 3 + 2];
    normals[i * 3] = candNorm[idx * 3];
    normals[i * 3 + 1] = candNorm[idx * 3 + 1];
    normals[i * 3 + 2] = candNorm[idx * 3 + 2];
    parts[i] = candPart[idx];
    rands[i] = i / finalCount;
  }

  onStageProgress(0.66);
  const shades = await computeHashGridShadingAsync(
    candPos,
    positions,
    normals,
    signal,
    (f) => onStageProgress(0.66 + f * 0.30),
    0.048
  );

  return { positions, normals, parts, rands, shades, occGeometry: occMerged };
}

export interface HeroMetricsProps {
  protocolVersion: number;
  contractCount: number;
  totalTvlFormatted: string;
  provingText?: string;
  activeRootText: string;
  vkShort: string;
  loadingOnChain: boolean;
}

export function ZekCapPointCloudHero({ metrics }: { metrics: HeroMetricsProps }) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [phase, setPhase] = useState<"loading" | "ready">("loading");
  const [progress, setProgress] = useState(0);
  const [loadFailed, setLoadFailed] = useState(false);
  const [webglFailed, setWebglFailed] = useState(false);

  useEffect(() => {
    const container = stageRef.current;
    if (!container) return;

    let disposed = false;
    const abortCtrl = new AbortController();

    const reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: false,
        powerPreference: "high-performance",
        alpha: true,
      });
    } catch {
      setWebglFailed(true);
      setProgress(1);
      setPhase("ready");
      return () => {
        disposed = true;
        abortCtrl.abort();
      };
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    renderer.setPixelRatio(dpr);
    renderer.setClearColor(0x000000, 0);
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    renderer.domElement.style.display = "block";
    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
    const target = new THREE.Vector3(0, PIVOT_Y, 0);

    const sculptUniforms = {
      uTime: { value: 0 },
      uAssemble: { value: reducedMotion ? 1 : 0 },
      uSize: { value: 28 * dpr },
      uGlint: { value: -9 },
      uShine: { value: 99 },
      uRotMat: { value: new THREE.Matrix3() },
      uLight: { value: new THREE.Vector3(-1.1, 1.35, 2.5) },
      uRingCenter: { value: new THREE.Vector2(0, PIVOT_Y) },
      uRingRadius: { value: 0.4 },
      uInk: { value: new THREE.Color("#e8e4c5") },
      uBlue: { value: new THREE.Color("#86e8b7") },
      uCream: { value: new THREE.Color("#fffbe6") },
      uViolet: { value: new THREE.Color("#86e8b7") },
      uIsLight: { value: 0 },
    };

    const lightGeo = new THREE.BufferGeometry();
    const lightPos = new Float32Array([-1.1, 1.35, 2.5]);
    lightGeo.setAttribute("position", new THREE.BufferAttribute(lightPos, 3));
    const lightUniforms = {
      uSize: { value: 230 * dpr },
      uOn: { value: reducedMotion ? 1 : 0 },
      uCream: { value: new THREE.Color("#fff8dc") },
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
    lightSprite.renderOrder = 3;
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
      uSize: { value: 19 * dpr },
      uOn: { value: reducedMotion ? 1 : 0 },
      uInk: { value: new THREE.Color("#86e8b7") },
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
    dustPoints.renderOrder = 0;
    scene.add(dustPoints);

    const updateSize = () => {
      const w = Math.max(container.clientWidth, 1);
      const h = Math.max(container.clientHeight, 1);
      const aspect = w / h;
      const tanHalf = Math.tan((15 * Math.PI) / 180);
      const dist = Math.max(2.25 / tanHalf, 1.85 / (tanHalf * aspect));
      camera.aspect = aspect;
      camera.position.set(0, PIVOT_Y, dist);
      camera.lookAt(target);
      if (w >= 1024) {
        // Shift 3D monolith cleanly into the right focal third so left 62px-68px display copy breathes freely
        camera.setViewOffset(w, h, -Math.round(w * 0.19), 0, w, h);
      } else {
        camera.clearViewOffset();
      }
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
    const lightPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -2.5);
    const rayHit = new THREE.Vector3();
    const targetLight = new THREE.Vector3(-1.1, 1.35, 2.5);
    const currentLight = new THREE.Vector3(-1.1, 1.35, 2.5);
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
      targetHead.set(0.45 * ndc.x, 0.18 * ndc.y);
      hasPointer = true;
      lastPointerTime = performance.now();
    };
    const onPointerLeave = () => {
      hasPointer = false;
    };

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerdown", onPointerMove, { passive: true });
    window.addEventListener("pointerleave", onPointerLeave, { passive: true });

    let sculptGeo: THREE.BufferGeometry | null = null;
    let sculptMat: THREE.ShaderMaterial | null = null;
    let sculptPoints: THREE.Points | null = null;
    let occGeo: THREE.BufferGeometry | null = null;
    let occMat: THREE.MeshBasicMaterial | null = null;
    let occMesh: THREE.Mesh | null = null;

    let rafId = 0;
    let loaderRafId = 0;
    let simStartMs = 0;
    let prevMs = 0;
    let glintCycleStart = 4.2;
    let phaseFlipped = false;
    let assetsReady = false;
    let targetProgress = 0;
    let visualProgress = 0;
    let lastShownTick = -1;
    let loaderHoldUntilMs = 0;
    let loaderPrevMs = performance.now();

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
        sculptUniforms.uRotMat.value.identity();
        if (occMesh) {
          occMesh.visible = true;
          occMesh.rotation.set(0, 0, 0, "YXZ");
        }
        renderer.render(scene, camera);
        return;
      }

      sculptUniforms.uTime.value = t;
      dustUniforms.uTime.value = t;

      const assemble = Math.min(1, t / 1.85);
      sculptUniforms.uAssemble.value = assemble;

      if (!phaseFlipped && assemble > 0.02) {
        phaseFlipped = true;
        setPhase("ready");
      }

      const lEase = 1 - Math.exp(-dt * 4);
      lightUniforms.uOn.value += (Math.min(1, 1.6 * assemble) - lightUniforms.uOn.value) * lEase;
      const dEase = 1 - Math.exp(-dt * 0.8);
      dustUniforms.uOn.value += (1 - dustUniforms.uOn.value) * dEase;

      // Single diagonal highlight wave t = 2.2 .. 4.3
      if (t >= 2.2 && t <= 4.3) {
        const s = (t - 2.2) / 2.1;
        sculptUniforms.uShine.value = 2.5 - (1 - (1 - s) * (1 - s)) * 6.5;
      } else {
        sculptUniforms.uShine.value = 99;
      }

      // Periodic quiet glint sweeping across Witness gap & monolith edges
      if (t >= glintCycleStart) {
        const gs = (t - glintCycleStart) / 1.1;
        if (gs <= 1) {
          sculptUniforms.uGlint.value = -0.8 + gs * 1.6;
        } else {
          sculptUniforms.uGlint.value = -9;
          glintCycleStart += 4.2;
        }
      }

      const pointerStale = !hasPointer || nowMs - lastPointerTime > 2500;
      if (pointerStale) {
        targetLight.set(1.65 * Math.sin(0.42 * t), 0.35 + 0.72 * Math.cos(0.31 * t), 2.5);
        targetHead.set(0.28 * Math.sin(0.42 * t), 0.12 * Math.cos(0.31 * t));
        const idleL = 1 - Math.exp(-dt * 1.5);
        currentLight.lerp(targetLight, idleL);
        currentHead.lerp(targetHead, idleL);
      } else {
        currentLight.lerp(targetLight, 1 - Math.exp(-dt * 5));
        currentHead.lerp(targetHead, 1 - Math.exp(-dt * 3));
      }

      const rotY = currentHead.x * 0.48 + t * 0.09;
      const rotX = -currentHead.y * 0.34;
      sculptUniforms.uLight.value.copy(currentLight);

      // Extract exact 3x3 rotation matrix from occMesh so points & Z-occluder match down to the bit!
      if (occMesh) {
        occMesh.visible = assemble >= 0.96;
        occMesh.rotation.set(rotX, rotY, 0, "YXZ");
        occMesh.updateMatrix();
        sculptUniforms.uRotMat.value.setFromMatrix4(occMesh.matrix);
      } else {
        const tmpMat = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rotX, rotY, 0, "YXZ"));
        sculptUniforms.uRotMat.value.setFromMatrix4(tmpMat);
      }

      lightPos[0] = currentLight.x;
      lightPos[1] = currentLight.y;
      lightPos[2] = currentLight.z;
      (lightGeo.getAttribute("position") as THREE.BufferAttribute).needsUpdate = true;

      renderer.render(scene, camera);
      rafId = requestAnimationFrame(renderLoop);
    };

    const loaderLoop = (nowMs: number) => {
      if (disposed) return;
      const dt = Math.min(0.033, Math.max(0.001, (nowMs - loaderPrevMs) / 1000));
      loaderPrevMs = nowMs;

      if (loaderHoldUntilMs > 0) {
        if (nowMs >= loaderHoldUntilMs) {
          if (sculptPoints) sculptPoints.visible = true;
          if (occMesh && reducedMotion) occMesh.visible = true;
          if (!phaseFlipped) {
            phaseFlipped = true;
            setPhase("ready");
          }
          rafId = requestAnimationFrame(renderLoop);
          return;
        }
        loaderRafId = requestAnimationFrame(loaderLoop);
        return;
      }

      // Advance smoothly per frame (dt-clamped) around the full 360° ring without jumping over intermediate counts,
      // including when prefers-reduced-motion is set so the determinate 000->100 status indicator never snaps.
      const maxStep = dt * 0.78;
      const ceiling = assetsReady ? 1 : Math.min(0.96, Math.max(targetProgress, 0.08));
      visualProgress = Math.min(ceiling, visualProgress + maxStep);

      if (assetsReady && visualProgress >= 0.995) {
        visualProgress = 1;
        setProgress(1);
        loaderHoldUntilMs = nowMs + 280;
        loaderRafId = requestAnimationFrame(loaderLoop);
        return;
      }

      const nextTick = Math.min(99, Math.round(visualProgress * 100));
      const nextRingTick = Math.floor(visualProgress * RING_COUNT);
      const packedTick = nextTick * 100 + nextRingTick;
      if (packedTick !== lastShownTick) {
        lastShownTick = packedTick;
        setProgress(visualProgress);
      }
      loaderRafId = requestAnimationFrame(loaderLoop);
    };
    loaderRafId = requestAnimationFrame(loaderLoop);

    // Stream M1 crystal GLB with byte download progress feeding the smooth 96-dot + arc clockwise loader ring
    // and verify its SHA-256 checksum against public model manifest.
    (async () => {
      try {
        await nextAnimationFrame(abortCtrl.signal);
        renderer.render(scene, camera);
        const [modelManifestRes, res] = await Promise.all([
          fetch(MODEL_MANIFEST_URL, { signal: abortCtrl.signal }),
          fetch(MODEL_URL, { signal: abortCtrl.signal }),
        ]);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        if (!modelManifestRes.ok) throw new Error(`Model manifest HTTP ${modelManifestRes.status}`);

        const modelManifest = (await modelManifestRes.json()) as { sha256?: string };

        const contentLen = Number(res.headers.get("content-length") || "0");
        let combined: Uint8Array;

        if (res.body) {
          const reader = res.body.getReader();
          const chunks: Uint8Array[] = [];
          let received = 0;
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            if (disposed) return;
            chunks.push(value);
            received += value.byteLength;
            targetProgress = contentLen > 0 ? Math.min(0.16, (received / contentLen) * 0.16) : Math.min(0.16, received / 60_000);
          }
          combined = new Uint8Array(received);
          let off = 0;
          for (const ch of chunks) {
            combined.set(ch, off);
            off += ch.byteLength;
          }
        } else {
          combined = new Uint8Array(await res.arrayBuffer());
        }
        if (disposed) return;
        targetProgress = Math.max(targetProgress, 0.18);

        if (modelManifest.sha256) {
          const digest = await sha256HexSafe(combined);
          if (digest !== modelManifest.sha256) {
            throw new Error(`GLB integrity mismatch (${digest})`);
          }
        }
        if (disposed) return;
        targetProgress = Math.max(targetProgress, 0.21);

        const arrayBuf = combined.buffer.slice(
          combined.byteOffset,
          combined.byteOffset + combined.byteLength
        ) as ArrayBuffer;

        const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
          new GLTFLoader().parse(arrayBuf, "", resolve, reject);
        });
        if (disposed) return;
        targetProgress = Math.max(targetProgress, 0.22);

        const built = await buildMonolithBuffersFromGLTFAsync(
          gltf.scene,
          abortCtrl.signal,
          (p) => {
            targetProgress = Math.max(targetProgress, p);
          }
        );
        if (disposed) {
          built.occGeometry.dispose();
          return;
        }

        // Pass 1: Invisible Z-buffer occluder eliminating back-face X-ray dot bleed
        occGeo = built.occGeometry;
        occMat = new THREE.MeshBasicMaterial({
          colorWrite: false,
          depthWrite: true,
          side: THREE.FrontSide,
          polygonOffset: true,
          polygonOffsetFactor: 2.0,
          polygonOffsetUnits: 2.0,
        });
        occMesh = new THREE.Mesh(occGeo, occMat);
        occMesh.position.set(0, PIVOT_Y, 0);
        occMesh.rotation.order = "YXZ";
        occMesh.visible = false;
        occMesh.renderOrder = 1;
        scene.add(occMesh);

        // Pass 2: 66,000 soft Gaussian monolith dots
        sculptGeo = new THREE.BufferGeometry();
        sculptGeo.setAttribute("position", new THREE.BufferAttribute(built.positions, 3));
        sculptGeo.setAttribute("aNormal", new THREE.BufferAttribute(built.normals, 3));
        sculptGeo.setAttribute("aRand", new THREE.BufferAttribute(built.rands, 1));
        sculptGeo.setAttribute("aPart", new THREE.BufferAttribute(built.parts, 1));
        sculptGeo.setAttribute("aShade", new THREE.BufferAttribute(built.shades, 2));

        sculptMat = new THREE.ShaderMaterial({
          vertexShader: SCULPT_VERTEX_SHADER,
          fragmentShader: SCULPT_FRAGMENT_SHADER,
          uniforms: sculptUniforms,
          transparent: true,
          depthWrite: false,
          depthTest: true,
          blending: sculptUniforms.uIsLight.value > 0.5 ? THREE.NormalBlending : THREE.AdditiveBlending,
        });
        sculptPoints = new THREE.Points(sculptGeo, sculptMat);
        sculptPoints.frustumCulled = false;
        sculptPoints.visible = false;
        sculptPoints.renderOrder = 2;
        scene.add(sculptPoints);

        targetProgress = 1;
        assetsReady = true;
      } catch (err) {
        if (!disposed && !(err instanceof DOMException && err.name === "AbortError")) {
          cancelAnimationFrame(loaderRafId);
          setLoadFailed(true);
        }
      }
    })();

    const syncWebglTheme = () => {
      const isLight = document.documentElement.classList.contains("light");
      sculptUniforms.uIsLight.value = isLight ? 1 : 0;
      sculptUniforms.uInk.value.set(isLight ? "#2e161a" : "#e8e4c5");
      sculptUniforms.uBlue.value.set(isLight ? "#0d7a56" : "#86e8b7");
      sculptUniforms.uCream.value.set(isLight ? "#5e1c23" : "#fffbe6");
      sculptUniforms.uViolet.value.set(isLight ? "#0d7a56" : "#86e8b7");
      dustUniforms.uInk.value.set(isLight ? "#0d7a56" : "#86e8b7");
      dustMat.blending = isLight ? THREE.NormalBlending : THREE.AdditiveBlending;
      dustMat.needsUpdate = true;
      lightSprite.visible = !isLight;
      if (sculptMat) {
        sculptMat.blending = isLight ? THREE.NormalBlending : THREE.AdditiveBlending;
        sculptMat.needsUpdate = true;
      }
    };
    syncWebglTheme();
    const themeObserver = new MutationObserver(syncWebglTheme);
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "data-theme"],
    });

    return () => {
      disposed = true;
      themeObserver.disconnect();
      abortCtrl.abort();
      cancelAnimationFrame(loaderRafId);
      cancelAnimationFrame(rafId);
      ro.disconnect();
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerdown", onPointerMove);
      window.removeEventListener("pointerleave", onPointerLeave);
      if (sculptGeo) sculptGeo.dispose();
      if (sculptMat) sculptMat.dispose();
      if (occGeo) occGeo.dispose();
      if (occMat) occMat.dispose();
      lightGeo.dispose();
      lightMat.dispose();
      dustGeo.dispose();
      dustMat.dispose();
      renderer.dispose();
    };
  }, []);

  const clampedProgress = Math.min(1, Math.max(0, progress));
  const litDots = Math.round(clampedProgress * RING_COUNT);
  const ringCircles = Array.from({ length: RING_COUNT }, (_, i) => {
    const angle = (i / RING_COUNT) * Math.PI * 2 - Math.PI / 2;
    const cx = (RING_RADIUS_PX * Math.cos(angle)).toFixed(2);
    const cy = (RING_RADIUS_PX * Math.sin(angle)).toFixed(2);
    const lit = i < litDots;
    const head = !loadFailed && clampedProgress > 0 && clampedProgress < 1 && i === litDots;
    return { i, cx, cy, lit, head };
  });
  const headAngle = clampedProgress * Math.PI * 2 - Math.PI / 2;
  const headX = (RING_RADIUS_PX * Math.cos(headAngle)).toFixed(2);
  const headY = (RING_RADIUS_PX * Math.sin(headAngle)).toFixed(2);
  const arcOffset = RING_CIRCUMFERENCE * (1 - clampedProgress);

  const roundedPct = String(Math.min(100, Math.round(clampedProgress * 100))).padStart(3, "0");

  return (
    <section
      data-phase={phase}
      className="relative w-full min-h-[calc(100svh-4rem)] flex flex-col justify-between overflow-hidden bg-canvas border-b border-line select-none"
    >
      {/* Background stage + grain + ambient glow STRICTLY BEHIND (z-0 / z-[1]) the transparent WebGL canvas */}
      <div
        aria-hidden="true"
        className="zekcap-grain pointer-events-none absolute inset-0 z-0"
        style={{
          backgroundImage:
            "radial-gradient(circle at 69% 48%, var(--hero-glow) 0%, var(--bg) 60%)",
        }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none hidden lg:block absolute inset-y-0 left-0 w-[44%] z-[1] bg-gradient-to-r from-canvas/85 to-transparent"
      />

      <div
        ref={stageRef}
        aria-hidden="true"
        className="absolute inset-0 z-[3]"
        style={
          webglFailed
            ? {
                backgroundImage:
                  "radial-gradient(circle at 60% 50%, var(--hero-glow) 0%, var(--bg) 65%)",
              }
            : undefined
        }
      />

      {/* 96-Dot Ring Loader */}
      <div
        role="progressbar"
        aria-label="Loading the 66,000 WebGL dots"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(progress * 100)}
        className={`pointer-events-none absolute inset-0 z-[6] grid place-items-center transition-opacity duration-300 ${
          phase === "ready" ? "opacity-0" : "opacity-100"
        }`}
      >
        <div className="relative w-[220px] h-[220px] lg:translate-x-[19vw]">
          <svg
            viewBox="-110 -110 220 220"
            className="w-full h-full overflow-visible"
            aria-hidden="true"
          >
            <circle
              cx="0"
              cy="0"
              r={RING_RADIUS_PX}
              fill="none"
              stroke="var(--border)"
              strokeWidth="1"
            />
            {clampedProgress > 0 && !loadFailed && (
              <circle
                cx="0"
                cy="0"
                r={RING_RADIUS_PX}
                fill="none"
                stroke="var(--text-primary)"
                strokeOpacity="0.78"
                strokeWidth="2"
                strokeLinecap="round"
                transform="rotate(-90)"
                strokeDasharray={RING_CIRCUMFERENCE}
                strokeDashoffset={arcOffset}
                style={{ filter: "drop-shadow(0 0 5px color-mix(in srgb, var(--accent) 35%, transparent))" }}
              />
            )}
            {ringCircles.map((c) => (
              <circle
                key={c.i}
                cx={c.cx}
                cy={c.cy}
                r={c.head ? 3.2 : c.lit ? 2.25 : 1.4}
                fill={c.head ? "var(--accent)" : c.lit ? "var(--text-primary)" : "var(--border-strong)"}
              />
            ))}
            {!loadFailed && clampedProgress > 0 && clampedProgress < 1 && (
              <circle
                cx={headX}
                cy={headY}
                r={6}
                fill="none"
                stroke="var(--accent)"
                strokeOpacity="0.65"
                strokeWidth="1.25"
              />
            )}
          </svg>
          <span className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-[60%] font-mono text-[34px] tracking-[0.02em] tabular-nums text-ink whitespace-nowrap">
            {loadFailed ? "Error" : roundedPct}
          </span>
          <span className="absolute top-1/2 left-1/2 -translate-x-1/2 translate-y-[26px] font-mono text-[11px] uppercase tracking-[0.14em] text-brand/75 whitespace-nowrap">
            {loadFailed ? "Refresh to retry" : "66,000 DOTS"}
          </span>
        </div>
      </div>

      {/* Main Split Editorial Hero Stage */}
      <div className="relative z-10 max-w-7xl w-full mx-auto px-4 sm:px-6 pt-3 sm:pt-6 pb-2 flex-1 flex flex-col justify-between lg:justify-center pointer-events-none">
        <div
          className={`pointer-events-auto lg:max-w-[680px] space-y-4 sm:space-y-5 rounded-2xl lg:rounded-none bg-card/75 lg:bg-transparent backdrop-blur-[1px] lg:backdrop-blur-none p-3.5 sm:p-0 transition-all duration-[900ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
            phase === "ready" ? "opacity-100 translate-y-0" : "opacity-0 translate-y-3"
          }`}
        >
          <div className="inline-flex items-center gap-2 rounded-full border border-line-strong bg-brand/12 px-3.5 py-1.5 font-mono text-[11px] uppercase tracking-[0.16em] text-brand">
            <span className="h-2 w-2 rounded-full bg-brand" />
            <span>Beta · Stellar Testnet · Protocol 30</span>
          </div>

          <h1 className="font-display text-[36px] sm:text-5xl lg:text-[52px] xl:text-[60px] font-bold tracking-[-0.04em] text-ink leading-[1.0]">
            Borrow against XLM{" "}
            <br className="hidden lg:block" />
            <span className="text-brand">
              without showing what you earn.
            </span>
          </h1>

          <p className="text-sm sm:text-[17px] text-ink/85 leading-[1.5] max-w-[44ch]">
            Lock XLM, borrow tUSDC, tEURC, tUSDT0 or tETH, and get the same XLM back when you repay.
            Your browser proves you qualify; lenders see pass or fail, never your income.
          </p>

          <div className="flex flex-wrap gap-3 pt-0.5">
            <Link
              href="/dashboard/borrow"
              className="inline-flex items-center gap-2.5 rounded-xl bg-brand hover:bg-brand-hover active:scale-[0.98] px-5 sm:px-6 py-3 text-sm sm:text-base font-semibold text-brand-ink shadow-xl shadow-black/15 transition-all whitespace-nowrap"
            >
              <span>Take a loan</span>
              <ArrowRight className="h-4 w-4" />
            </Link>
            <Link
              href="/vaults"
              className="inline-flex items-center gap-2.5 rounded-xl border border-line-strong bg-card/90 backdrop-blur-md hover:bg-elevated hover:border-ink/40 px-5 py-3 text-sm sm:text-base font-medium text-ink transition-colors whitespace-nowrap"
            >
              <ShieldCheck className="h-4 w-4 text-brand" />
              <span>Fund a vault</span>
            </Link>
          </div>
        </div>

        <div className="h-28 sm:h-44 lg:hidden" aria-hidden="true" />
      </div>

      {/* Bottom Hero Telemetry Strip */}
      <div
        className={`relative z-10 max-w-7xl w-full mx-auto px-4 sm:px-6 pb-4 sm:pb-5 transition-all duration-[900ms] delay-300 ${
          phase === "ready" ? "opacity-100 translate-y-0" : "opacity-0 translate-y-2"
        }`}
      >
        <div className="border-t border-line-strong/80 pt-3.5 sm:pt-4 grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 items-center">
          <div>
            <div className="font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
              Vault liquidity (USD)
            </div>
            <div className="font-display text-lg sm:text-xl font-semibold text-brand tabular-nums mt-0.5">
              {metrics.loadingOnChain ? "Syncing..." : metrics.totalTvlFormatted}
            </div>
          </div>

          <div>
            <div className="font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
              Client Proving
            </div>
            <div className="font-display text-lg sm:text-xl font-semibold text-ink tabular-nums mt-0.5">
              {metrics.provingText ?? "Groth16, in browser"}
            </div>
          </div>

          <div className="hidden lg:block">
            <div className="font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
              Exposure Guard
            </div>
            <div className="font-display text-lg sm:text-xl font-semibold text-ink mt-0.5">
              One limit, 4 assets
            </div>
          </div>

          <div className="col-span-2 lg:col-span-1 flex lg:justify-end">
            <a
              href="#how-it-works"
              className="inline-flex items-center gap-2 rounded-lg border border-line bg-card/90 hover:border-brand/60 px-3.5 py-2 font-mono text-xs uppercase tracking-[0.16em] text-ink hover:text-brand transition-colors"
            >
              <span>How it works</span>
              <ArrowDown className="h-3.5 w-3.5" />
            </a>
          </div>
        </div>
      </div>
    </section>
  );
}
