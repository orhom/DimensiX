import type { TwoLevelBVH } from '../bvh/BVHBuilder';
import type { WorldSettings } from '../world/WorldSettings';
import { hexToLinearRgb, srgbToLinearChannel } from './PbrColorMath';

export const EMISSIVE_TRI_TEXELS = 5;
export const MAX_EMISSIVE_TRIANGLES = 8192;

export interface UnifiedBackgroundState {
  skyVisible: boolean;
  backgroundType: 'sky' | 'solid';
  showProceduralSky: boolean;
  rawHex: string;
  backgroundBrightness: number;
  backgroundExposure: number;
  linearBaseRgb: [number, number, number];
  effectiveLinearRgb: [number, number, number];
  envLightingEnabled: boolean;
}

export interface StudioFillBalance {
  enabled: boolean;
  userFillScale: number;
  ambientFillScale: number;
  sunDirectScale: number;
}

export interface EmissiveTrianglePack {
  emissiveTriData: Float32Array;
  emissiveTriWidth: number;
  emissiveTriHeight: number;
  emissiveTriCount: number;
  emissiveTotalPower: number;
}

export function resolveUnifiedBackgroundState(world: WorldSettings): UnifiedBackgroundState {
  const skyVisible = world.skyVisible !== false;
  const backgroundType: 'sky' | 'solid' = world.backgroundType === 'solid' ? 'solid' : 'sky';
  const showProceduralSky = skyVisible && backgroundType === 'sky';
  const rawHex = normalizeBgHex(world.backgroundColor);
  const backgroundBrightness = clampNum(world.backgroundBrightness ?? 1.0, 0, 4);
  const backgroundExposure = clampNum(world.backgroundExposure ?? 1.0, 0.1, 4);
  const linearBaseRgb = hexToLinearRgb(rawHex);
  const scale = backgroundBrightness * backgroundExposure;
  return {
    skyVisible,
    backgroundType,
    showProceduralSky,
    rawHex,
    backgroundBrightness,
    backgroundExposure,
    linearBaseRgb,
    effectiveLinearRgb: [
      linearBaseRgb[0] * scale,
      linearBaseRgb[1] * scale,
      linearBaseRgb[2] * scale,
    ],
    envLightingEnabled: world.environmentLightingEnabled !== false,
  };
}

export function computeUnifiedStudioFillBalance(
  hasUserLights: boolean,
  envLightingEnabled: boolean,
  isHdriMode: boolean,
): StudioFillBalance {
  if (!envLightingEnabled) {
    return {
      enabled: false,
      userFillScale: 0,
      ambientFillScale: 0,
      sunDirectScale: 0,
    };
  }
  if (isHdriMode) {
    return {
      enabled: true,
      userFillScale: 0,
      ambientFillScale: 0,
      sunDirectScale: 0,
    };
  }
  return {
    enabled: true,
    userFillScale: hasUserLights ? 0.55 : 1.0,
    ambientFillScale: hasUserLights ? 0.6 : 1.0,
    sunDirectScale: hasUserLights ? 0.65 : 1.0,
  };
}

/**
 * Extracts all world-space triangles belonging to emissive materials (mat.emissive > 0)
 * and builds a cumulative power CDF table for exact Next-Event Estimation + MIS
 * across both GPU WebGL2 and CPU BVH Path Tracing.
 */
export function buildEmissiveTriangleLightPack(
  bvh: TwoLevelBVH,
  materialsData: Float32Array,
  matTexels = 8,
): EmissiveTrianglePack {
  const collected: Array<{
    p0: [number, number, number];
    p1: [number, number, number];
    p2: [number, number, number];
    uv0: [number, number];
    uv1: [number, number];
    uv2: [number, number];
    area: number;
    power: number;
    matIdx: number;
    doubleSided: number;
  }> = [];

  for (const inst of bvh.instances) {
    const blas = bvh.blases[inst.blasIndex];
    if (!blas) continue;
    const m = inst.worldMatrix;

    for (const tri of blas.orderedTriangles) {
      const matIdx = inst.materialBaseOffset + tri.materialIndex;
      const matFloatBase = matIdx * matTexels * 4;
      if (matFloatBase + 11 >= materialsData.length) continue;

      const er = materialsData[matFloatBase + 8];
      const eg = materialsData[matFloatBase + 9];
      const eb = materialsData[matFloatBase + 10];
      const maxEm = Math.max(er, eg, eb);
      if (maxEm <= 1e-4) continue;

      const p0 = transformPt(m, tri.p0);
      const p1 = transformPt(m, tri.p1);
      const p2 = transformPt(m, tri.p2);

      const e1x = p1[0] - p0[0];
      const e1y = p1[1] - p0[1];
      const e1z = p1[2] - p0[2];
      const e2x = p2[0] - p0[0];
      const e2y = p2[1] - p0[1];
      const e2z = p2[2] - p0[2];

      const cx = e1y * e2z - e1z * e2y;
      const cy = e1z * e2x - e1x * e2z;
      const cz = e1x * e2y - e1y * e2x;
      const area = 0.5 * Math.hypot(cx, cy, cz);
      if (!Number.isFinite(area) || area <= 1e-8) continue;

      const doubleSided = materialsData[matFloatBase + 11] > 0.5 ? 1 : 0;
      const lum = Math.max(1e-4, 0.2126 * er + 0.7152 * eg + 0.0722 * eb);
      const power = lum * area * Math.PI * (doubleSided > 0 ? 2.0 : 1.0);

      collected.push({
        p0,
        p1,
        p2,
        uv0: tri.uv0,
        uv1: tri.uv1,
        uv2: tri.uv2,
        area,
        power,
        matIdx,
        doubleSided,
      });

      if (collected.length >= MAX_EMISSIVE_TRIANGLES) break;
    }
    if (collected.length >= MAX_EMISSIVE_TRIANGLES) break;
  }

  const count = collected.length;
  const emissiveTriWidth = 250; // exact multiple of EMISSIVE_TRI_TEXELS (5) -> 50 tris per row
  const safeCount = Math.max(1, count);
  const totalTexels = safeCount * EMISSIVE_TRI_TEXELS;
  const emissiveTriHeight = Math.max(1, Math.ceil(totalTexels / emissiveTriWidth));
  const emissiveTriData = new Float32Array(emissiveTriWidth * emissiveTriHeight * 4);

  if (count === 0) {
    return {
      emissiveTriData,
      emissiveTriWidth,
      emissiveTriHeight,
      emissiveTriCount: 0,
      emissiveTotalPower: 0,
    };
  }

  let totalPower = 0;
  for (const item of collected) {
    totalPower += item.power;
  }
  const safeTotal = Math.max(1e-8, totalPower);

  let running = 0;
  for (let i = 0; i < count; i++) {
    const t = collected[i];
    running += t.power;
    const cdfUpper = i === count - 1 ? 1.0 : Math.min(1.0, running / safeTotal);
    const base = i * EMISSIVE_TRI_TEXELS * 4;

    // T0: v0.xyz, area
    emissiveTriData[base + 0] = t.p0[0];
    emissiveTriData[base + 1] = t.p0[1];
    emissiveTriData[base + 2] = t.p0[2];
    emissiveTriData[base + 3] = t.area;

    // T1: v1.xyz, cdfUpper
    emissiveTriData[base + 4] = t.p1[0];
    emissiveTriData[base + 5] = t.p1[1];
    emissiveTriData[base + 6] = t.p1[2];
    emissiveTriData[base + 7] = cdfUpper;

    // T2: v2.xyz, matIndex
    emissiveTriData[base + 8] = t.p2[0];
    emissiveTriData[base + 9] = t.p2[1];
    emissiveTriData[base + 10] = t.p2[2];
    emissiveTriData[base + 11] = t.matIdx;

    // T3: uv0.xy, uv1.xy
    emissiveTriData[base + 12] = t.uv0[0];
    emissiveTriData[base + 13] = t.uv0[1];
    emissiveTriData[base + 14] = t.uv1[0];
    emissiveTriData[base + 15] = t.uv1[1];

    // T4: uv2.xy, power, doubleSided
    emissiveTriData[base + 16] = t.uv2[0];
    emissiveTriData[base + 17] = t.uv2[1];
    emissiveTriData[base + 18] = t.power;
    emissiveTriData[base + 19] = t.doubleSided;
  }

  return {
    emissiveTriData,
    emissiveTriWidth,
    emissiveTriHeight,
    emissiveTriCount: count,
    emissiveTotalPower: totalPower,
  };
}

export function hexToSrgbBytes(hex: string): [number, number, number] {
  const clean = normalizeBgHex(hex);
  const n = parseInt(clean.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function linearRgbToHex(rgb: readonly [number, number, number]): string {
  const toHex = (lin: number) => {
    const c = Math.max(0, Math.min(1, lin));
    const srgb = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
    return Math.max(0, Math.min(255, Math.round(srgb * 255)))
      .toString(16)
      .padStart(2, '0')
      .toUpperCase();
  };
  return `#${toHex(rgb[0])}${toHex(rgb[1])}${toHex(rgb[2])}`;
}

export function srgbHexFromScalar(v: number): number {
  return srgbToLinearChannel(v);
}

function normalizeBgHex(hex: string | undefined): string {
  if (typeof hex === 'string') {
    const trimmed = hex.trim();
    const withHash = trimmed.startsWith('#') ? trimmed : `#${trimmed}`;
    if (/^#[0-9a-fA-F]{6}$/.test(withHash)) {
      return withHash.toUpperCase();
    }
    if (/^#[0-9a-fA-F]{3}$/.test(withHash)) {
      const r = withHash[1];
      const g = withHash[2];
      const b = withHash[3];
      return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
    }
  }
  return '#808080';
}

function clampNum(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.min(max, Math.max(min, v));
}

function transformPt(m: number[], p: readonly [number, number, number]): [number, number, number] {
  return [
    m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
    m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
    m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14],
  ];
}
