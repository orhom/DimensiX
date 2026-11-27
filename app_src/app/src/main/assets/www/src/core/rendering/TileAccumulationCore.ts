import {
  acesFilmicStepHillRgb,
  clamp01,
  linearToSrgbChannel,
} from './PbrColorMath';

export interface TilePostProcessParams {
  exposure: number;
  contrast: number;
  gamma: number;
  toneMappingMode: 0 | 1 | 2;
  denoiseStrength: number;
}

export interface TileAccumSlot {
  sumFloat: Float32Array;
  sampleCount: number;
  tw: number;
  th: number;
}

export class TileAccumulationStore {
  private readonly slots = new Map<string, TileAccumSlot>();

  accumulateTileBatch(
    tileKey: string,
    tw: number,
    th: number,
    batchSamples: number,
    incomingRgba: Float32Array,
    incomingIsSum: boolean,
    flipY: boolean,
  ): TileAccumSlot {
    const expectedLen = tw * th * 4;
    let slot = this.slots.get(tileKey);
    if (!slot || slot.tw !== tw || slot.th !== th) {
      slot = {
        sumFloat: new Float32Array(expectedLen),
        sampleCount: 0,
        tw,
        th,
      };
      this.slots.set(tileKey, slot);
    }

    const dst = slot.sumFloat;
    const scale = incomingIsSum ? 1 : Math.max(1, batchSamples);

    for (let y = 0; y < th; y++) {
      const srcY = flipY ? th - 1 - y : y;
      const srcRowBase = srcY * tw * 4;
      const dstRowBase = y * tw * 4;

      for (let x = 0; x < tw; x++) {
        const si = srcRowBase + x * 4;
        const di = dstRowBase + x * 4;

        const r = incomingRgba[si];
        const g = incomingRgba[si + 1];
        const b = incomingRgba[si + 2];

        dst[di] += Number.isFinite(r) && r > 0 ? r * scale : 0;
        dst[di + 1] += Number.isFinite(g) && g > 0 ? g * scale : 0;
        dst[di + 2] += Number.isFinite(b) && b > 0 ? b * scale : 0;
        dst[di + 3] = 1;
      }
    }

    slot.sampleCount += Math.max(1, Math.round(batchSamples));
    return slot;
  }

  releaseTile(tileKey: string): void {
    this.slots.delete(tileKey);
  }

  clear(): void {
    this.slots.clear();
  }

  getTileCount(): number {
    return this.slots.size;
  }
}

export interface FullFrameBloomParams extends TilePostProcessParams {
  bloomEnabled: boolean;
  bloomThreshold: number;
  bloomRadius: number;
  bloomIntensity: number;
}

/**
 * Computes denoised linear HDR RGB floats (3 floats per pixel) from an accumulated tile slot.
 */
export function resolveTileDenoisedHdrRgb(
  slot: TileAccumSlot,
  denoiseStrength: number,
): Float32Array {
  const { tw, th, sumFloat, sampleCount } = slot;
  const invSamples = 1 / Math.max(1, sampleCount);
  const pixelCount = tw * th;

  const meanRgb = new Float32Array(pixelCount * 3);
  for (let i = 0; i < pixelCount; i++) {
    const s = i * 4;
    const m = i * 3;
    meanRgb[m] = sumFloat[s] * invSamples;
    meanRgb[m + 1] = sumFloat[s + 1] * invSamples;
    meanRgb[m + 2] = sumFloat[s + 2] * invSamples;
  }

  const adaptiveWeight = denoiseStrength * clamp01(1 - sampleCount / 112);
  if (adaptiveWeight <= 0.02) {
    return meanRgb;
  }

  const outRgb = new Float32Array(pixelCount * 3);
  const sigmaColor = 0.14 + (0.35 - 0.14) * adaptiveWeight;
  const twoSigma2 = 2 * sigmaColor * sigmaColor;

  for (let y = 0; y < th; y++) {
    for (let x = 0; x < tw; x++) {
      const mIdx = (y * tw + x) * 3;
      const cR = meanRgb[mIdx];
      const cG = meanRgb[mIdx + 1];
      const cB = meanRgb[mIdx + 2];

      const cLum = 0.2126 * cR + 0.7152 * cG + 0.0722 * cB;
      const denomLum = Math.max(cLum + 0.15, 0.15);
      let accR = 0;
      let accG = 0;
      let accB = 0;
      let totalW = 0;

      for (let dy = -2; dy <= 2; dy++) {
        const ny = y + dy;
        const cy = ny < 0 ? 0 : ny >= th ? th - 1 : ny;
        const dy2 = dy * dy;
        for (let dx = -2; dx <= 2; dx++) {
          const nx = x + dx;
          const cx = nx < 0 ? 0 : nx >= tw ? tw - 1 : nx;
          const nBase = (cy * tw + cx) * 3;
          const nR = meanRgb[nBase];
          const nG = meanRgb[nBase + 1];
          const nB = meanRgb[nBase + 2];

          const nLum = 0.2126 * nR + 0.7152 * nG + 0.0722 * nB;
          const lumDiff = Math.abs(nLum - cLum) / denomLum;
          const wSpatial = Math.exp(-(dx * dx + dy2) / 4.5);
          const wRange = Math.exp(-(lumDiff * lumDiff) / twoSigma2);
          const w = wSpatial * wRange;

          accR += nR * w;
          accG += nG * w;
          accB += nB * w;
          totalW += w;
        }
      }

      const invW = 1 / Math.max(totalW, 1e-5);
      outRgb[mIdx] = cR + (accR * invW - cR) * adaptiveWeight;
      outRgb[mIdx + 1] = cG + (accG * invW - cG) * adaptiveWeight;
      outRgb[mIdx + 2] = cB + (accB * invW - cB) * adaptiveWeight;
    }
  }

  return outRgb;
}

/**
 * Converts a tile's accumulated linear HDR sum buffer into an 8-bit sRGB RGBA8 buffer
 * with adaptive edge-preserving denoising, exposure, tone mapping, contrast, and gamma.
 */
export function resolveTileToRgba8(
  slot: TileAccumSlot,
  params: TilePostProcessParams,
): Uint8ClampedArray {
  const { tw, th } = slot;
  const pixelCount = tw * th;
  const denoisedRgb = resolveTileDenoisedHdrRgb(slot, params.denoiseStrength);
  const out = new Uint8ClampedArray(pixelCount * 4);
  const gammaExp = 2.2 / Math.max(0.1, params.gamma);
  const applyGamma = Math.abs(params.gamma - 2.2) > 0.01;

  for (let i = 0; i < pixelCount; i++) {
    const mIdx = i * 3;
    const hR = denoisedRgb[mIdx] * params.exposure;
    const hG = denoisedRgb[mIdx + 1] * params.exposure;
    const hB = denoisedRgb[mIdx + 2] * params.exposure;

    let mR: number;
    let mG: number;
    let mB: number;

    if (params.toneMappingMode === 0) {
      mR = clamp01(hR);
      mG = clamp01(hG);
      mB = clamp01(hB);
    } else if (params.toneMappingMode === 1) {
      mR = clamp01(hR / (1 + hR));
      mG = clamp01(hG / (1 + hG));
      mB = clamp01(hB / (1 + hB));
    } else {
      [mR, mG, mB] = acesFilmicStepHillRgb(hR, hG, hB, 1.0);
    }

    let sR = clamp01((linearToSrgbChannel(mR) - 0.5) * params.contrast + 0.5);
    let sG = clamp01((linearToSrgbChannel(mG) - 0.5) * params.contrast + 0.5);
    let sB = clamp01((linearToSrgbChannel(mB) - 0.5) * params.contrast + 0.5);

    if (applyGamma) {
      sR = Math.pow(sR, gammaExp);
      sG = Math.pow(sG, gammaExp);
      sB = Math.pow(sB, gammaExp);
    }

    const oIdx = i * 4;
    out[oIdx] = Math.round(sR * 255);
    out[oIdx + 1] = Math.round(sG * 255);
    out[oIdx + 2] = Math.round(sB * 255);
    out[oIdx + 3] = 255;
  }

  return out;
}

/**
 * Applies full-image separable HDR Bloom + Tone Mapping + Contrast + Gamma cleanly
 * across tile boundaries on a denoised linear HDR RGB buffer.
 */
export function applyHdrBloomAndToneMapFrame(
  hdrRgb: Float32Array,
  width: number,
  height: number,
  params: FullFrameBloomParams,
): Uint8ClampedArray {
  const pixelCount = width * height;
  const exposed = new Float32Array(pixelCount * 3);
  for (let i = 0; i < pixelCount * 3; i++) {
    exposed[i] = Math.max(0, hdrRgb[i] * params.exposure);
  }

  if (params.bloomEnabled && params.bloomIntensity > 0.001 && width >= 4 && height >= 4) {
    // Multi-mip (4-level) HDR Bloom pyramid matching GPU 5-mip UnrealBloom halo
    const mipW: number[] = [];
    const mipH: number[] = [];
    const mips: Float32Array[] = [];
    let mw = width;
    let mh = height;
    for (let lvl = 0; lvl < 4; lvl++) {
      mw = Math.max(2, Math.floor(mw * 0.5));
      mh = Math.max(2, Math.floor(mh * 0.5));
      mipW.push(mw);
      mipH.push(mh);
      mips.push(new Float32Array(mw * mh * 3));
    }

    const knee = Math.max(params.bloomThreshold * 0.35, 0.08);
    const b0w = mipW[0];
    const b0h = mipH[0];
    const mip0 = mips[0];

    // 1. Mip 0: Karis-weighted bright-pass extraction matching UnrealBloomPass
    for (let y = 0; y < b0h; y++) {
      const sy0 = Math.min(height - 1, y * 2);
      const sy1 = Math.min(height - 1, sy0 + 1);
      for (let x = 0; x < b0w; x++) {
        const sx0 = Math.min(width - 1, x * 2);
        const sx1 = Math.min(width - 1, sx0 + 1);
        const coords = [
          (sy0 * width + sx0) * 3,
          (sy0 * width + sx1) * 3,
          (sy1 * width + sx0) * 3,
          (sy1 * width + sx1) * 3,
        ];
        let accR = 0;
        let accG = 0;
        let accB = 0;
        let wSum = 0;
        for (const sBase of coords) {
          const r = exposed[sBase];
          const g = exposed[sBase + 1];
          const b = exposed[sBase + 2];
          const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
          const maxCh = Math.max(r, g, b);
          const energy = Math.max(lum, maxCh * 0.72);
          const edge0 = Math.max(0, params.bloomThreshold - knee);
          const edge1 = params.bloomThreshold + knee * 0.35;
          const t = clamp01((energy - edge0) / Math.max(edge1 - edge0, 1e-5));
          const ramp = t * t * (3 - 2 * t);
          const br = Math.min(24, r * ramp);
          const bg = Math.min(24, g * ramp);
          const bb = Math.min(24, b * ramp);
          const kw = 1 / (1 + Math.max(br, bg, bb) * 0.25);
          accR += br * kw;
          accG += bg * kw;
          accB += bb * kw;
          wSum += kw;
        }
        const invW = 1 / Math.max(wSum, 1e-5);
        const dBase = (y * b0w + x) * 3;
        mip0[dBase] = accR * invW;
        mip0[dBase + 1] = accG * invW;
        mip0[dBase + 2] = accB * invW;
      }
    }

    // 2. Downsample Mip 1..3 with 2x2 + 3x3 tent smoothing
    for (let lvl = 1; lvl < mips.length; lvl++) {
      const sw = mipW[lvl - 1];
      const sh = mipH[lvl - 1];
      const dw = mipW[lvl];
      const dh = mipH[lvl];
      const src = mips[lvl - 1];
      const dst = mips[lvl];
      for (let y = 0; y < dh; y++) {
        const cy = Math.min(sh - 1, y * 2);
        const yu = Math.max(0, cy - 1);
        const yd = Math.min(sh - 1, cy + 1);
        for (let x = 0; x < dw; x++) {
          const cx = Math.min(sw - 1, x * 2);
          const xl = Math.max(0, cx - 1);
          const xr = Math.min(sw - 1, cx + 1);
          const dIdx = (y * dw + x) * 3;
          const c00 = (yu * sw + xl) * 3;
          const c10 = (yu * sw + cx) * 3;
          const c20 = (yu * sw + xr) * 3;
          const c01 = (cy * sw + xl) * 3;
          const c11 = (cy * sw + cx) * 3;
          const c21 = (cy * sw + xr) * 3;
          const c02 = (yd * sw + xl) * 3;
          const c12 = (yd * sw + cx) * 3;
          const c22 = (yd * sw + xr) * 3;
          for (let ch = 0; ch < 3; ch++) {
            dst[dIdx + ch] =
              (src[c11 + ch] * 4 +
                (src[c10 + ch] + src[c01 + ch] + src[c21 + ch] + src[c12 + ch]) * 2 +
                (src[c00 + ch] + src[c20 + ch] + src[c02 + ch] + src[c22 + ch])) /
              16;
          }
        }
      }
    }

    // 3. Upsample Mip 3 -> 0 with bilinear tent filter + additive accumulation
    const mipWeight = 0.72 * (0.75 + clamp01(params.bloomRadius) * 0.65);
    for (let lvl = mips.length - 2; lvl >= 0; lvl--) {
      const sw = mipW[lvl + 1];
      const sh = mipH[lvl + 1];
      const dw = mipW[lvl];
      const dh = mipH[lvl];
      const low = mips[lvl + 1];
      const high = mips[lvl];
      for (let y = 0; y < dh; y++) {
        const fy = (y / Math.max(1, dh)) * sh - 0.5;
        const y0 = Math.max(0, Math.min(sh - 1, Math.floor(fy)));
        const y1 = Math.max(0, Math.min(sh - 1, y0 + 1));
        const ty = Math.max(0, Math.min(1, fy - y0));
        for (let x = 0; x < dw; x++) {
          const fx = (x / Math.max(1, dw)) * sw - 0.5;
          const x0 = Math.max(0, Math.min(sw - 1, Math.floor(fx)));
          const x1 = Math.max(0, Math.min(sw - 1, x0 + 1));
          const tx = Math.max(0, Math.min(1, fx - x0));
          const w00 = (1 - tx) * (1 - ty);
          const w10 = tx * (1 - ty);
          const w01 = (1 - tx) * ty;
          const w11 = tx * ty;
          const i00 = (y0 * sw + x0) * 3;
          const i10 = (y0 * sw + x1) * 3;
          const i01 = (y1 * sw + x0) * 3;
          const i11 = (y1 * sw + x1) * 3;
          const dIdx = (y * dw + x) * 3;
          for (let ch = 0; ch < 3; ch++) {
            const up = low[i00 + ch] * w00 + low[i10 + ch] * w10 + low[i01 + ch] * w01 + low[i11 + ch] * w11;
            high[dIdx + ch] += up * mipWeight;
          }
        }
      }
    }

    // 4. Composite final mip0 onto full HDR frame before ACES Filmic tone mapping
    const bInt = params.bloomIntensity;
    for (let y = 0; y < height; y++) {
      const fy = (y / Math.max(1, height)) * b0h - 0.5;
      const y0 = Math.max(0, Math.min(b0h - 1, Math.floor(fy)));
      const y1 = Math.max(0, Math.min(b0h - 1, y0 + 1));
      const ty = Math.max(0, Math.min(1, fy - y0));

      for (let x = 0; x < width; x++) {
        const fx = (x / Math.max(1, width)) * b0w - 0.5;
        const x0 = Math.max(0, Math.min(b0w - 1, Math.floor(fx)));
        const x1 = Math.max(0, Math.min(b0w - 1, x0 + 1));
        const tx = Math.max(0, Math.min(1, fx - x0));

        const i00 = (y0 * b0w + x0) * 3;
        const i10 = (y0 * b0w + x1) * 3;
        const i01 = (y1 * b0w + x0) * 3;
        const i11 = (y1 * b0w + x1) * 3;
        const w00 = (1 - tx) * (1 - ty);
        const w10 = tx * (1 - ty);
        const w01 = (1 - tx) * ty;
        const w11 = tx * ty;

        const dIdx = (y * width + x) * 3;
        exposed[dIdx] += (mip0[i00] * w00 + mip0[i10] * w10 + mip0[i01] * w01 + mip0[i11] * w11) * bInt;
        exposed[dIdx + 1] += (mip0[i00 + 1] * w00 + mip0[i10 + 1] * w10 + mip0[i01 + 1] * w01 + mip0[i11 + 1] * w11) * bInt;
        exposed[dIdx + 2] += (mip0[i00 + 2] * w00 + mip0[i10 + 2] * w10 + mip0[i01 + 2] * w01 + mip0[i11 + 2] * w11) * bInt;
      }
    }
  }

  const out = new Uint8ClampedArray(pixelCount * 4);
  const gammaExp = 2.2 / Math.max(0.1, params.gamma);
  const applyGamma = Math.abs(params.gamma - 2.2) > 0.01;
  for (let i = 0; i < pixelCount; i++) {
    const mIdx = i * 3;
    const hR = exposed[mIdx];
    const hG = exposed[mIdx + 1];
    const hB = exposed[mIdx + 2];

    let mR: number;
    let mG: number;
    let mB: number;

    if (params.toneMappingMode === 0) {
      mR = clamp01(hR);
      mG = clamp01(hG);
      mB = clamp01(hB);
    } else if (params.toneMappingMode === 1) {
      mR = clamp01(hR / (1 + hR));
      mG = clamp01(hG / (1 + hG));
      mB = clamp01(hB / (1 + hB));
    } else {
      [mR, mG, mB] = acesFilmicStepHillRgb(hR, hG, hB, 1.0);
    }

    let sR = clamp01((linearToSrgbChannel(mR) - 0.5) * params.contrast + 0.5);
    let sG = clamp01((linearToSrgbChannel(mG) - 0.5) * params.contrast + 0.5);
    let sB = clamp01((linearToSrgbChannel(mB) - 0.5) * params.contrast + 0.5);

    if (applyGamma) {
      sR = Math.pow(sR, gammaExp);
      sG = Math.pow(sG, gammaExp);
      sB = Math.pow(sB, gammaExp);
    }

    const oIdx = i * 4;
    out[oIdx] = Math.round(sR * 255);
    out[oIdx + 1] = Math.round(sG * 255);
    out[oIdx + 2] = Math.round(sB * 255);
    out[oIdx + 3] = 255;
  }

  return out;
}
