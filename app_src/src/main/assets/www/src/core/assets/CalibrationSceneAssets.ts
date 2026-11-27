import type { PbrTextureRegistry } from './PbrTextureRegistry';
import type { WorldEnvironmentRegistry } from '../world/WorldEnvironmentLibrary';

export const CALIBRATION_TEX_IDS = {
  baseColor: 'cal_wood_albedo',
  normal: 'cal_wood_normal',
  roughness: 'cal_wood_roughness',
  ao: 'cal_wood_ao',
  height: 'cal_wood_height',
} as const;

export const CALIBRATION_HDRI_ID = 'cal_studio_hdri';

const TEX_SIZE = 512;
const HDRI_W = 256;
const HDRI_H = 128;

function clampByte(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/**
 * Deterministically builds seamless tileable 512x512 top-down wood-plank PBR maps
 * and a 256x128 asymmetric studio HDRI without any external network requests.
 */
export function ensureCalibrationAssetsRegistered(
  textureRegistry: PbrTextureRegistry,
  worldEnvRegistry: WorldEnvironmentRegistry,
): boolean {
  let registeredAny = false;

  const missingTex =
    !textureRegistry.has(CALIBRATION_TEX_IDS.baseColor) ||
    !textureRegistry.has(CALIBRATION_TEX_IDS.normal) ||
    !textureRegistry.has(CALIBRATION_TEX_IDS.roughness) ||
    !textureRegistry.has(CALIBRATION_TEX_IDS.ao) ||
    !textureRegistry.has(CALIBRATION_TEX_IDS.height);

  if (missingTex) {
    const pixelCount = TEX_SIZE * TEX_SIZE;
    const heightMap = new Float32Array(pixelCount);
    const albedoRgba = new Uint8Array(pixelCount * 4);
    const normalRgba = new Uint8Array(pixelCount * 4);
    const roughRgba = new Uint8Array(pixelCount * 4);
    const aoRgba = new Uint8Array(pixelCount * 4);

    for (let y = 0; y < TEX_SIZE; y++) {
      const v = (y + 0.5) / TEX_SIZE;
      const vPlank = v * 4.0;
      const row = Math.floor(vPlank);
      const vLocal = vPlank - row;

      for (let x = 0; x < TEX_SIZE; x++) {
        const u = (x + 0.5) / TEX_SIZE;
        const uShifted = u * 2.0 + (row % 2) * 0.5;
        const col = Math.floor(uShifted) % 2;
        const uLocal = uShifted - Math.floor(uShifted);

        // Beveled plank seam mask (1 = plank interior, 0 = deep groove)
        const distV = Math.min(vLocal, 1.0 - vLocal);
        const distU = Math.min(uLocal, 1.0 - uLocal);
        const edgeV = smoothstep(0.018, 0.065, distV);
        const edgeU = smoothstep(0.009, 0.032, distU);
        const plankMask = Math.min(edgeV, edgeU);

        // Periodic wood grain waves (exact integer cycles over 0..1 so tiling has 0 seams)
        const plankSeed = ((row * 3 + col * 5) % 4) * 0.25;
        const warp =
          0.035 * Math.sin(2 * Math.PI * (u * 2.0 + plankSeed)) +
          0.018 * Math.cos(2 * Math.PI * (v * 8.0 + u * 3.0));
        const ringPhase = (v * 20.0 + warp * 12.0 + plankSeed * 6.0) * 2 * Math.PI;
        const rings = 0.5 + 0.5 * Math.sin(ringPhase);
        const fineFibers =
          0.5 +
          0.5 *
            Math.sin(
              2 * Math.PI * (v * 64.0 + u * 4.0 + 0.3 * Math.sin(2 * Math.PI * u * 6.0)),
            );
        const knotDx = ((uLocal - 0.72) * 2.0);
        const knotDy = ((vLocal - 0.38) * 1.4);
        const knotDist = Math.sqrt(knotDx * knotDx + knotDy * knotDy);
        const knotFactor = Math.exp(-knotDist * knotDist * 28.0);

        const toneShift = ((row * 17 + col * 31) % 7) / 6.0 - 0.5;
        const grain = 0.65 * rings + 0.35 * fineFibers;

        // Height [0..1]
        const h = clamp01(
          plankMask * (0.58 + 0.28 * grain - 0.14 * knotFactor) + (1.0 - plankMask) * 0.08,
        );
        const idx = y * TEX_SIZE + x;
        heightMap[idx] = h;

        // Base Color in sRGB [0..255]: warm oak planks with dark grooves & subtle knot
        const rBase = 178 + toneShift * 26 - grain * 42 - knotFactor * 48;
        const gBase = 120 + toneShift * 18 - grain * 34 - knotFactor * 42;
        const bBase = 68 + toneShift * 10 - grain * 22 - knotFactor * 30;
        const grooveMix = 1.0 - plankMask;

        const rSrgb = rBase * (1 - grooveMix * 0.78) + 28 * grooveMix;
        const gSrgb = gBase * (1 - grooveMix * 0.80) + 18 * grooveMix;
        const bSrgb = bBase * (1 - grooveMix * 0.82) + 12 * grooveMix;

        const p = idx * 4;
        albedoRgba[p + 0] = clampByte(rSrgb);
        albedoRgba[p + 1] = clampByte(gSrgb);
        albedoRgba[p + 2] = clampByte(bSrgb);
        albedoRgba[p + 3] = 255;

        // Linear Roughness: polished grain valleys ~0.34, raised matte grain ~0.56, grooves ~0.88
        const roughLin = clamp01(
          (0.36 + 0.20 * (1.0 - grain) - 0.08 * knotFactor) * plankMask +
            0.88 * (1.0 - plankMask),
        );
        const roughByte = clampByte(roughLin * 255);
        roughRgba[p + 0] = roughByte;
        roughRgba[p + 1] = roughByte;
        roughRgba[p + 2] = roughByte;
        roughRgba[p + 3] = 255;

        // Linear AO: plank body ~0.95..1.0, groove occlusion ~0.32
        const aoLin = clamp01(0.32 + 0.68 * Math.pow(plankMask, 0.75) * (0.9 + 0.1 * grain));
        const aoByte = clampByte(aoLin * 255);
        aoRgba[p + 0] = aoByte;
        aoRgba[p + 1] = aoByte;
        aoRgba[p + 2] = aoByte;
        aoRgba[p + 3] = 255;
      }
    }

    // Second pass: wrap-aware tangent-space Normal map from heightMap gradients
    const normalSlope = 5.5;
    for (let y = 0; y < TEX_SIZE; y++) {
      const yPrev = (y - 1 + TEX_SIZE) % TEX_SIZE; // larger UV v (top-down row-1 is +v)
      const yNext = (y + 1) % TEX_SIZE; // smaller UV v
      for (let x = 0; x < TEX_SIZE; x++) {
        const xPrev = (x - 1 + TEX_SIZE) % TEX_SIZE;
        const xNext = (x + 1) % TEX_SIZE;

        const dHdu = (heightMap[y * TEX_SIZE + xNext] - heightMap[y * TEX_SIZE + xPrev]) * 0.5;
        const dHdv = (heightMap[yPrev * TEX_SIZE + x] - heightMap[yNext * TEX_SIZE + x]) * 0.5;

        let nx = -dHdu * normalSlope;
        let ny = -dHdv * normalSlope;
        let nz = 1.0;
        const len = Math.hypot(nx, ny, nz) || 1.0;
        nx /= len;
        ny /= len;
        nz /= len;

        const p = (y * TEX_SIZE + x) * 4;
        normalRgba[p + 0] = clampByte((nx * 0.5 + 0.5) * 255);
        normalRgba[p + 1] = clampByte((ny * 0.5 + 0.5) * 255);
        normalRgba[p + 2] = clampByte((nz * 0.5 + 0.5) * 255);
        normalRgba[p + 3] = 255;
      }
    }

    if (!textureRegistry.has(CALIBRATION_TEX_IDS.baseColor)) {
      textureRegistry.registerRawRgba(
        CALIBRATION_TEX_IDS.baseColor,
        'Calibration Oak Albedo',
        TEX_SIZE,
        TEX_SIZE,
        albedoRgba,
      );
      registeredAny = true;
    }
    if (!textureRegistry.has(CALIBRATION_TEX_IDS.normal)) {
      textureRegistry.registerRawRgba(
        CALIBRATION_TEX_IDS.normal,
        'Calibration Oak Normal',
        TEX_SIZE,
        TEX_SIZE,
        normalRgba,
      );
      registeredAny = true;
    }
    if (!textureRegistry.has(CALIBRATION_TEX_IDS.roughness)) {
      textureRegistry.registerRawRgba(
        CALIBRATION_TEX_IDS.roughness,
        'Calibration Oak Roughness',
        TEX_SIZE,
        TEX_SIZE,
        roughRgba,
      );
      registeredAny = true;
    }
    if (!textureRegistry.has(CALIBRATION_TEX_IDS.ao)) {
      textureRegistry.registerRawRgba(
        CALIBRATION_TEX_IDS.ao,
        'Calibration Oak AO',
        TEX_SIZE,
        TEX_SIZE,
        aoRgba,
      );
      registeredAny = true;
    }
    if (!textureRegistry.has(CALIBRATION_TEX_IDS.height)) {
      const heightRgba = new Uint8Array(pixelCount * 4);
      for (let i = 0; i < pixelCount; i++) {
        const b = clampByte(heightMap[i] * 255);
        const p = i * 4;
        heightRgba[p + 0] = b;
        heightRgba[p + 1] = b;
        heightRgba[p + 2] = b;
        heightRgba[p + 3] = 255;
      }
      textureRegistry.registerRawRgba(
        CALIBRATION_TEX_IDS.height,
        'Calibration Oak Height',
        TEX_SIZE,
        TEX_SIZE,
        heightRgba,
      );
      registeredAny = true;
    }
  }

  if (!worldEnvRegistry.get(CALIBRATION_HDRI_ID)) {
    const rgbaFloat32 = new Float32Array(HDRI_W * HDRI_H * 4);
    // Asymmetric warm softbox at +X/+Y/+Z and cool rim panel at -X/+Y/-Z
    const keyLen = Math.hypot(0.65, 0.58, 0.48);
    const kx = 0.65 / keyLen;
    const ky = 0.58 / keyLen;
    const kz = 0.48 / keyLen;

    const rimLen = Math.hypot(-0.74, 0.34, -0.58);
    const rx = -0.74 / rimLen;
    const ry = 0.34 / rimLen;
    const rz = -0.58 / rimLen;

    for (let y = 0; y < HDRI_H; y++) {
      // Bottom-to-top rows (y=0 = v=0 = nadir, y=H-1 = v=1 = zenith)
      const v = (y + 0.5) / HDRI_H;
      const theta = (1.0 - v) * Math.PI;
      const sinTheta = Math.sin(theta);
      const dy = Math.cos(theta);

      for (let x = 0; x < HDRI_W; x++) {
        const u = (x + 0.5) / HDRI_W;
        const phi = (u - 0.5) * Math.PI * 2.0;
        const dx = sinTheta * Math.cos(phi);
        const dz = sinTheta * Math.sin(phi);

        // Studio cyclorama ambient base
        let r = 0.045;
        let g = 0.055;
        let b = 0.08;
        if (dy > 0) {
          const t = clamp01(dy);
          r = 0.09 * (1 - t) + 0.035 * t;
          g = 0.12 * (1 - t) + 0.065 * t;
          b = 0.18 * (1 - t) + 0.125 * t;
        } else {
          const t = clamp01(-dy);
          r = 0.06 * (1 - t) + 0.028 * t;
          g = 0.055 * (1 - t) + 0.025 * t;
          b = 0.05 * (1 - t) + 0.025 * t;
        }

        // Warm HDR key softbox (directional & asymmetric so hdriRotation is obvious)
        const keyDot = dx * kx + dy * ky + dz * kz;
        if (keyDot > 0.87) {
          const box = smoothstep(0.87, 0.955, keyDot);
          r += box * 6.8;
          g += box * 5.9;
          b += box * 4.8;
        }

        // Cool cyan rim light panel
        const rimDot = dx * rx + dy * ry + dz * rz;
        if (rimDot > 0.85) {
          const rim = smoothstep(0.85, 0.945, rimDot);
          r += rim * 1.05;
          g += rim * 2.3;
          b += rim * 3.5;
        }

        // Subtle overhead fill strip
        if (dy > 0.88) {
          const top = smoothstep(0.88, 0.98, dy);
          r += top * 0.85;
          g += top * 0.95;
          b += top * 1.1;
        }

        const idx = (y * HDRI_W + x) * 4;
        rgbaFloat32[idx + 0] = r;
        rgbaFloat32[idx + 1] = g;
        rgbaFloat32[idx + 2] = b;
        rgbaFloat32[idx + 3] = 1.0;
      }
    }

    worldEnvRegistry.register({
      id: CALIBRATION_HDRI_ID,
      name: 'Calibration Studio HDRI',
      sourceType: 'hdr',
      isHdr: true,
      width: HDRI_W,
      height: HDRI_H,
      rgbaFloat32,
    });
    registeredAny = true;
  }

  return registeredAny;
}
