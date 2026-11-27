export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/**
 * Exact IEC 61966-2-1 sRGB EOTF (sRGB encoded [0..1] -> Linear Light [0..1]),
 * matching Three.js sRGBTransferEOTF.
 */
export function srgbToLinearChannel(c: number): number {
  const x = clamp01(c);
  return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
}

/**
 * Exact IEC 61966-2-1 Linear -> sRGB OETF, matching Three.js sRGBTransferOETF.
 */
export function linearToSrgbChannel(c: number): number {
  const x = clamp01(c);
  return x < 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - 0.055;
}

export function hexToLinearRgb(hex: string): [number, number, number] {
  const cleaned = hex.trim().replace(/^#/, '');
  const full =
    cleaned.length === 3
      ? cleaned
          .split('')
          .map((ch) => ch + ch)
          .join('')
      : cleaned;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) {
    return [srgbToLinearChannel(0x80 / 255), srgbToLinearChannel(0x80 / 255), srgbToLinearChannel(0x80 / 255)];
  }
  const n = parseInt(full, 16);
  return [
    srgbToLinearChannel(((n >> 16) & 255) / 255),
    srgbToLinearChannel(((n >> 8) & 255) / 255),
    srgbToLinearChannel((n & 255) / 255),
  ];
}

/**
 * Exact Stephen Hill ACES Filmic Tone Mapping used by Three.js ACESFilmicToneMapping.
 * Note: Three.js multiplies input color by (exposure / 0.6) before ACESInputMat.
 */
export function rrtAndOdtFit(v: number): number {
  const a = v * (v + 0.0245786) - 0.000090537;
  const b = v * (0.983729 * v + 0.432951) + 0.238081;
  return a / b;
}

export function acesFilmicStepHillRgb(
  rIn: number,
  gIn: number,
  bIn: number,
  exposure = 1.0,
): [number, number, number] {
  const scale = exposure / 0.6;
  const r = Math.max(0, rIn) * scale;
  const g = Math.max(0, gIn) * scale;
  const b = Math.max(0, bIn) * scale;

  // ACESInputMat (row-major matrix values from Three.js tonemapping_pars_fragment.glsl.js)
  const inR = 0.59719 * r + 0.35458 * g + 0.04823 * b;
  const inG = 0.07600 * r + 0.90834 * g + 0.01566 * b;
  const inB = 0.02840 * r + 0.13383 * g + 0.83777 * b;

  const fitR = rrtAndOdtFit(inR);
  const fitG = rrtAndOdtFit(inG);
  const fitB = rrtAndOdtFit(inB);

  // ACESOutputMat
  const outR = clamp01(1.60475 * fitR - 0.53108 * fitG - 0.07367 * fitB);
  const outG = clamp01(-0.10208 * fitR + 1.10813 * fitG - 0.00605 * fitB);
  const outB = clamp01(-0.00327 * fitR - 0.07276 * fitG + 1.07602 * fitB);

  return [outR, outG, outB];
}

/**
 * Exact Three.js lights_physical_fragment dielectric F0 formula:
 * F0 = pow((ior - 1) / (ior + 1), 2) * specularIntensity * specularColor,
 * blended toward diffuseColor by metalness.
 */
export function computeMaterialF0Rgb(
  albedo: readonly [number, number, number],
  metalness: number,
  ior: number,
  specularIntensity: number,
  specularColor: readonly [number, number, number],
): [number, number, number] {
  const safeIor = Math.max(1.0, ior);
  const ratio = (safeIor - 1) / (safeIor + 1);
  const dielectricBase = ratio * ratio * Math.max(0, specularIntensity);
  const dR = Math.min(1, dielectricBase * specularColor[0]);
  const dG = Math.min(1, dielectricBase * specularColor[1]);
  const dB = Math.min(1, dielectricBase * specularColor[2]);
  const m = clamp01(metalness);
  return [
    dR + (albedo[0] - dR) * m,
    dG + (albedo[1] - dG) * m,
    dB + (albedo[2] - dB) * m,
  ];
}

/**
 * Matches Three.js common.glsl.js equirectUv(dir) + WebGLMaterials envMapRotation
 * (scene.environmentRotation.y = +rotationRad -> ray rotated by -rotationRad around +Y).
 */
export function equirectUvFromDir(
  dx: number,
  dy: number,
  dz: number,
  rotationRad = 0,
): [number, number] {
  const c = Math.cos(rotationRad);
  const s = Math.sin(rotationRad);
  const rx = dx * c - dz * s;
  const rz = dx * s + dz * c;
  const uRaw = Math.atan2(rz, rx) / (Math.PI * 2) + 0.5;
  const u = uRaw - Math.floor(uRaw);
  const v = clamp01(Math.asin(Math.max(-1, Math.min(1, dy))) / Math.PI + 0.5);
  return [u, v];
}

/**
 * Resamples source top-down RGBA8 image into target (targetW x targetH) using bilinear filtering.
 * When `flipVertical` is true, output rows are written bottom-up (y=0 = bottom) for WebGL flipY=false.
 */
export function resampleRgbaBilinear(
  src: Uint8Array,
  srcW: number,
  srcH: number,
  targetW: number,
  targetH: number,
  flipVertical: boolean,
): Uint8Array {
  const out = new Uint8Array(targetW * targetH * 4);
  if (srcW <= 0 || srcH <= 0 || src.length < srcW * srcH * 4) {
    return out;
  }

  for (let y = 0; y < targetH; y++) {
    const destNormY = flipVertical ? (targetH - 1 - y + 0.5) / targetH : (y + 0.5) / targetH;
    const fy = Math.max(0, Math.min(srcH - 1, destNormY * srcH - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(srcH - 1, y0 + 1);
    const ty = fy - y0;

    for (let x = 0; x < targetW; x++) {
      const fx = Math.max(0, Math.min(srcW - 1, ((x + 0.5) / targetW) * srcW - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(srcW - 1, x0 + 1);
      const tx = fx - x0;

      const i00 = (y0 * srcW + x0) * 4;
      const i10 = (y0 * srcW + x1) * 4;
      const i01 = (y1 * srcW + x0) * 4;
      const i11 = (y1 * srcW + x1) * 4;

      const w00 = (1 - tx) * (1 - ty);
      const w10 = tx * (1 - ty);
      const w01 = (1 - tx) * ty;
      const w11 = tx * ty;

      const dIdx = (y * targetW + x) * 4;
      out[dIdx + 0] = Math.round(src[i00 + 0] * w00 + src[i10 + 0] * w10 + src[i01 + 0] * w01 + src[i11 + 0] * w11);
      out[dIdx + 1] = Math.round(src[i00 + 1] * w00 + src[i10 + 1] * w10 + src[i01 + 1] * w01 + src[i11 + 1] * w11);
      out[dIdx + 2] = Math.round(src[i00 + 2] * w00 + src[i10 + 2] * w10 + src[i01 + 2] * w01 + src[i11 + 2] * w11);
      out[dIdx + 3] = Math.round(src[i00 + 3] * w00 + src[i10 + 3] * w10 + src[i01 + 3] * w01 + src[i11 + 3] * w11);
    }
  }

  return out;
}
