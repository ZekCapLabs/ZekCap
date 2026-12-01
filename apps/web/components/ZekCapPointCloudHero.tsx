"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshSurfaceSampler } from "three/examples/jsm/math/MeshSurfaceSampler.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { ArrowDown, ArrowRight, Lock, ShieldAlert } from "lucide-react";
import { sha256HexSafe } from "../lib/crypto-safe";

const TOTAL_DOTS = 66_000;
const DUST_COUNT = 900;
const RING_COUNT = 96;
const RING_RADIUS_PX = 92;
const MODEL_URL = "/models/m1_pure_crystal.glb";
const MODEL_MANIFEST_URL = "/models/manifest.json";
const ARTIFACTS_MANIFEST_URL = "/artifacts/manifest.json";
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

  // Ring-to-monolith assembly entrance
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
  ) * sin(e * 3.14159265) * 0.40;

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

  float b = 0.40 + key * 0.40 + lit * 1.45 + rim * 0.34;
  b *= mix(0.55, 1.0, smoothstep(-0.25, 0.35, facing));

  // Real hash-grid curvature shading (brighter beveled edges, recessed crevices darker)
  float ridge = aShade.x;
  float thin = aShade.y;
  b *= ridge > 0.0 ? (1.0 + ridge * 0.90) : (1.0 + ridge * 0.48);
  b += thin * (0.25 + key * 0.30);

  // Glint pulses cleanly across the central Witness core and monolith seam
  float glint = 0.0;
  if (aPart > 3.5) {
    b *= 1.32;
    glint = uGlint > -2.0 ? smoothstep(0.32, 0.0, abs(homePos.y - (uGlint * 0.4 - 0.3))) * 0.75 + 0.55 : 0.65;
    b += glint * 0.45;
  } else if (uGlint > -2.0) {
    float bandG = smoothstep(0.14, 0.0, abs((homePos.x - homePos.y * 0.25) - uGlint));
    glint = bandG * 0.7;
    b += bandG * 0.65;
  }
  b *= 0.76 + r2 * 0.50;

  // Initial diagonal shine wave across the assembled monolith
  float band = homePos.y - homePos.x * 0.55 - uShine;
  float shine = exp(-band * band * 4.5);
  b += shine * 1.15;

  vec4 mv = modelViewMatrix * vec4(worldPos, 1.0);
  float depth = max(0.35, -mv.z);
  gl_Position = projectionMatrix * mv;

  gl_PointSize = max(1.0, uSize * (0.45 + r2 * r2 * 1.15) * (1.0 + shine * 0.45) / depth);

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

  float alpha = exp(-14.5 * r2) * vAlpha;
  vec3 col = uInk;
  col = mix(col, uCream, clamp((vBright - 0.82) * 0.45 + vShine * 0.5, 0.0, 0.72));

  if (vPart > 3.5) {
    // WitnessCore diamond inside the split gap
    col = mix(uViolet, uBlue, 0.45);
    col = mix(col, uCream, 0.25);
  }

  vec3 pulseCol = mix(uBlue, uViolet, 0.45);
  col = mix(col, pulseCol, clamp(vGlint * 0.55, 0.0, 0.85));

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
  vBright = (0.09 + aRand * 0.16) * uOn;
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

function computeHashGridShading(
  candPos: Float32Array,
  pts: Float32Array,
  norms: Float32Array,
  radius = 0.048
) {
  const halfCand = Math.floor(candPos.length / 6);
  const grid = new Map<string, number[]>();
  const invR = 1 / radius;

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
  }

  const nDots = pts.length / 3;
  const rawRidge = new Float32Array(nDots);
  const counts = new Float32Array(nDots);
  const r2Max = radius * radius;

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
  return shade;
}

function buildMonolithBuffersFromGLTF(gltfScene: THREE.Group) {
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
    }
    entries[mIdx].geom.dispose();
  }

  // 3D Voxel Grid uniformization (cell = 0.028 model units, 1.7x headroom)
  const cell = 0.028;
  const invCell = 1 / cell;
  const voxels = new Map<string, number[]>();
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

  const shades = computeHashGridShading(candPos, positions, normals, 0.048);

  return { positions, normals, parts, rands, shades, occGeometry: occMerged };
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
  const [loadFailed, setLoadFailed] = useState(false);
  const [webglFailed, setWebglFailed] = useState(false);
  const [r1csCount, setR1csCount] = useState<number | null>(null);

  useEffect(() => {
    const container = stageRef.current;
    if (!container) return;

    let disposed = false;
    const abortCtrl = new AbortController();

    fetch(ARTIFACTS_MANIFEST_URL, { signal: abortCtrl.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((artJson: { nonLinearConstraints?: number } | null) => {
        if (!disposed && artJson && typeof artJson.nonLinearConstraints === "number") {
          setR1csCount(artJson.nonLinearConstraints);
        }
      })
      .catch(() => {});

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
      return () => {
        disposed = true;
        abortCtrl.abort();
      };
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
    const target = new THREE.Vector3(0, PIVOT_Y, 0);

    const sculptUniforms = {
      uTime: { value: 0 },
      uAssemble: { value: reducedMotion ? 1 : 0 },
      uSize: { value: 26 * dpr },
      uGlint: { value: -9 },
      uShine: { value: 99 },
      uRotMat: { value: new THREE.Matrix3() },
      uLight: { value: new THREE.Vector3(-1.1, 1.35, 2.5) },
      uRingCenter: { value: new THREE.Vector2(0, PIVOT_Y) },
      uRingRadius: { value: 0.4 },
      uInk: { value: new THREE.Color("#c9d4b8") },
      uBlue: { value: new THREE.Color("#7fa8a3") },
      uCream: { value: new THREE.Color("#f0e5c8") },
      uViolet: { value: new THREE.Color("#9c64ff") },
    };

    const lightGeo = new THREE.BufferGeometry();
    const lightPos = new Float32Array([-1.1, 1.35, 2.5]);
    lightGeo.setAttribute("position", new THREE.BufferAttribute(lightPos, 3));
    const lightUniforms = {
      uSize: { value: 210 * dpr },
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
    dustPoints.renderOrder = 0;
    scene.add(dustPoints);

    const updateSize = () => {
      const w = Math.max(container.clientWidth, 1);
      const h = Math.max(container.clientHeight, 1);
      const aspect = w / h;
      const tanHalf = Math.tan((15 * Math.PI) / 180);
      const dist = Math.max(2.35 / tanHalf, 1.9 / (tanHalf * aspect));
      camera.aspect = aspect;
      camera.position.set(0, PIVOT_Y, dist);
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
    let simStartMs = 0;
    let prevMs = 0;
    let glintCycleStart = 4.2;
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

      const assemble = Math.min(1, t / 2.4);
      sculptUniforms.uAssemble.value = assemble;

      if (!phaseFlipped && assemble > 0.55) {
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

    // Stream M1 GLB with true byte download progress driving the 96-circle loader ring
    // and verify its SHA-256 checksum against public model manifest.
    (async () => {
      try {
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
            const pct = contentLen > 0 ? Math.min(0.95, received / contentLen) : Math.min(0.95, received / 10_000);
            setProgress(pct);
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

        if (modelManifest.sha256) {
          const digest = await sha256HexSafe(combined);
          if (digest !== modelManifest.sha256) {
            throw new Error(`GLB integrity mismatch (${digest})`);
          }
        }
        if (disposed) return;

        const arrayBuf = combined.buffer.slice(
          combined.byteOffset,
          combined.byteOffset + combined.byteLength
        ) as ArrayBuffer;

        const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
          new GLTFLoader().parse(arrayBuf, "", resolve, reject);
        });
        if (disposed) return;

        const built = buildMonolithBuffersFromGLTF(gltf.scene);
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
        occMesh.visible = reducedMotion;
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
          blending: THREE.AdditiveBlending,
        });
        sculptPoints = new THREE.Points(sculptGeo, sculptMat);
        sculptPoints.frustumCulled = false;
        sculptPoints.renderOrder = 2;
        scene.add(sculptPoints);

        setProgress(1);
        if (reducedMotion) {
          setPhase("ready");
          rafId = requestAnimationFrame(renderLoop);
        } else {
          window.setTimeout(() => {
            if (!disposed) rafId = requestAnimationFrame(renderLoop);
          }, 300);
        }
      } catch (err) {
        if (!disposed && !(err instanceof DOMException && err.name === "AbortError")) {
          setLoadFailed(true);
        }
      }
    })();

    return () => {
      disposed = true;
      abortCtrl.abort();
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

      {/* Perimeter contrast protection keeping center M1 proof monolith crisp */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-[2] bg-gradient-to-t from-[#090a0c] via-transparent to-[#090a0c]/50"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-[2] bg-gradient-to-r from-[#090a0c]/90 via-transparent to-[#090a0c]/86"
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
          <span className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-[60%] font-mono text-[34px] tracking-[0.02em] tabular-nums text-[#f0e5c8] whitespace-nowrap">
            {loadFailed ? "Error" : roundedPct}
          </span>
          <span className="absolute top-1/2 left-1/2 -translate-x-1/2 translate-y-[26px] font-mono text-[11px] uppercase tracking-[0.12em] text-[#f0e5c8]/50 whitespace-nowrap">
            {loadFailed ? "Refresh to retry" : "66,000 dots"}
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
          <span>{r1csCount !== null ? `${r1csCount.toLocaleString("en-US")} R1CS` : "Groth16 R1CS"}</span>
        </div>
      </div>

      {/* Perimeter Editorial Copy */}
      <div className="relative z-10 max-w-7xl w-full mx-auto px-4 sm:px-6 py-4 sm:py-8 flex-1 flex flex-col justify-between lg:flex-row lg:items-center gap-6 pointer-events-none">
        <div
          className={`pointer-events-auto lg:max-w-[430px] space-y-4 rounded-2xl lg:rounded-none bg-[#090a0c]/35 lg:bg-transparent backdrop-blur-[1px] lg:backdrop-blur-none p-3 sm:p-0 transition-all duration-[900ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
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

        <div className="h-56 sm:h-64 lg:hidden" aria-hidden="true" />

        <div
          className={`pointer-events-auto lg:max-w-[290px] lg:text-right space-y-2 rounded-xl lg:rounded-none bg-[#090a0c]/40 lg:bg-transparent backdrop-blur-[1px] lg:backdrop-blur-none p-3 sm:p-0 transition-all duration-[900ms] delay-150 ease-[cubic-bezier(0.22,1,0.36,1)] ${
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
          <span>Move light across the proof monolith</span>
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
