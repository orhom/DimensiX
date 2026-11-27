import { SKY_PRESET_DEFAULTS, type WorldSettings } from './WorldSettings';

export interface ComputedAtmosphereState {
  timeOfDay: number;
  sunElevationDeg: number;
  sunAzimuthDeg: number;
  sunDirection: [number, number, number];
  sunColor: [number, number, number];
  sunIntensity: number;

  moonDirection: [number, number, number];
  moonColor: [number, number, number];
  moonIntensity: number;

  dominantDirection: [number, number, number];
  dominantColor: [number, number, number];
  dominantIntensity: number;

  zenithColor: [number, number, number];
  horizonColor: [number, number, number];
  nadirColor: [number, number, number];
  ambientSkyColor: [number, number, number];
  ambientGroundColor: [number, number, number];
  ambientIntensity: number;

  dayFactor: number; // 0 (night) .. 1 (high noon)
  twilightFactor: number; // peak near sunrise/sunset
  starVisibility: number; // 0 .. 1
  cloudAttenuation: number; // 0.25 .. 1.0 sun occlusion by cloud coverage
  cloudOffset: number;
  cloudTint: [number, number, number];

  fogEnabled: boolean;
  fogColor: [number, number, number];
  fogDensity: number;
  fogStart: number;
  fogEnd: number;
  heightFog: number;
}

export function hexToLinearRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  return [
    Math.pow(clamp01(r), 2.2),
    Math.pow(clamp01(g), 2.2),
    Math.pow(clamp01(b), 2.2),
  ];
}

export function hexToSrgb01(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  return [
    clamp01(parseInt(clean.slice(0, 2), 16) / 255),
    clamp01(parseInt(clean.slice(2, 4), 16) / 255),
    clamp01(parseInt(clean.slice(4, 6), 16) / 255),
  ];
}

/**
 * Deterministic astronomical & atmospheric solver driving BOTH Real-Time Three.js
 * and GLSL3/CPU Path Tracing identically without external APIs.
 */
export function computeAtmosphereState(
  world: WorldSettings,
  elapsedTimeSec = 0,
): ComputedAtmosphereState {
  const preset = SKY_PRESET_DEFAULTS[world.skyPreset] ?? SKY_PRESET_DEFAULTS.clear_blue;
  const hours = world.dayNightEnabled ? world.timeOfDay : preset.timeOfDay;

  // Seasonal solar declination (-23.44 .. +23.44 deg)
  const declRad =
    THREE_DEG2RAD * 23.44 * Math.sin(((2 * Math.PI) / 365) * (world.dayOfYear - 81));
  const latRad = THREE_DEG2RAD * 34; // temperate studio latitude
  // Hour angle: 12:00 solar noon = 0 rad, 6:00 = -PI/2, 18:00 = +PI/2
  const hourAngle = ((hours - 12) / 12) * Math.PI;

  const sinAlt =
    Math.sin(latRad) * Math.sin(declRad) +
    Math.cos(latRad) * Math.cos(declRad) * Math.cos(hourAngle);
  const altRad = Math.asin(clamp(sinAlt, -1, 1));
  const cosAlt = Math.max(1e-4, Math.cos(altRad));

  // East-West azimuth rotation plus user HDRI yaw rotation
  const cosAz = clamp(
    (Math.sin(declRad) - Math.sin(latRad) * sinAlt) / (Math.cos(latRad) * cosAlt),
    -1,
    1,
  );
  let azRad = Math.acos(cosAz);
  if (Math.sin(hourAngle) > 0) {
    azRad = Math.PI * 2 - azRad;
  }
  const rotRad = world.hdriRotation * THREE_DEG2RAD;
  const totalAz = azRad + rotRad;

  const sunDir = normalize3([
    Math.cos(altRad) * Math.sin(totalAz),
    Math.sin(altRad),
    Math.cos(altRad) * Math.cos(totalAz),
  ]);

  // Moon tracks roughly opposite solar hour angle with slight inclination
  const moonAltRad = Math.asin(clamp(-sinAlt * 0.88 + 0.14, -1, 1));
  const moonAzRad = totalAz + Math.PI + 0.25;
  const moonDir = normalize3([
    Math.cos(moonAltRad) * Math.sin(moonAzRad),
    Math.sin(moonAltRad),
    Math.cos(moonAltRad) * Math.cos(moonAzRad),
  ]);

  const sunElevDeg = altRad / THREE_DEG2RAD;
  const sunAzDeg = ((totalAz / THREE_DEG2RAD) % 360 + 360) % 360;

  const dayFactor = smoothstep(-6, 18, sunElevDeg);
  const twilightFactor = Math.exp(-Math.pow((sunElevDeg - 2) / 7.5, 2));
  const starVisibility =
    clamp01(1 - smoothstep(-10, 4, sunElevDeg)) *
    clamp01(world.starDensity) *
    (world.cloudsEnabled ? 1 - world.cloudCoverage * world.cloudDensity * 0.65 : 1);

  const cloudBlocking = world.cloudsEnabled
    ? world.cloudCoverage * world.cloudDensity * 0.72
    : 0;
  const cloudAttenuation = clamp(1 - cloudBlocking, 0.25, 1);

  // Sun color temperature shifts warmly near horizon and cools at solar noon
  const noonSun: [number, number, number] = [1.0, 0.97, 0.92];
  const lowSun: [number, number, number] = [1.0, 0.48, 0.18];
  const sunColor = lerp3(lowSun, noonSun, smoothstep(-1, 24, sunElevDeg));

  const rawSunVis = smoothstep(-3, 12, sunElevDeg);
  const sunIntensity =
    rawSunVis * 3.1 * world.sunIntensityMultiplier * cloudAttenuation * world.environmentIntensity;

  const moonVis = smoothstep(-4, 15, moonAltRad / THREE_DEG2RAD) * (1 - dayFactor * 0.95);
  const moonColor: [number, number, number] = [0.62, 0.76, 1.0];
  const moonIntensity =
    moonVis *
    0.58 *
    world.moonIntensityMultiplier *
    (0.45 + 0.55 * cloudAttenuation) *
    world.environmentIntensity;

  const useSun = sunIntensity >= moonIntensity;
  const dominantDirection = useSun
    ? [sunDir[0], Math.max(0.08, sunDir[1]), sunDir[2]] as [number, number, number]
    : [moonDir[0], Math.max(0.08, moonDir[1]), moonDir[2]] as [number, number, number];
  const dominantColor = useSun ? sunColor : moonColor;
  const dominantIntensity = Math.max(0.02, useSun ? sunIntensity : moonIntensity);

  // Sky palette interpolation across Night -> Twilight -> Day, tinted by Sky Preset
  const nightZenith: [number, number, number] = [0.015, 0.025, 0.065];
  const nightHorizon: [number, number, number] = [0.05, 0.08, 0.16];
  const twilightZenith: [number, number, number] = [0.14, 0.19, 0.42];
  const twilightHorizon: [number, number, number] = [0.95, 0.46, 0.22];
  const dayZenith = preset.zenithTint;
  const dayHorizon = preset.horizonTint;

  let zenithColor = lerp3(nightZenith, dayZenith, dayFactor);
  let horizonColor = lerp3(nightHorizon, dayHorizon, dayFactor);
  zenithColor = lerp3(zenithColor, twilightZenith, twilightFactor * 0.65);
  horizonColor = lerp3(horizonColor, twilightHorizon, twilightFactor * 0.78);

  // Overcast/stormy desaturation blends sky smoothly toward preset storm/cloud palette
  if (world.skyPreset === 'overcast' || world.skyPreset === 'stormy') {
    const stormPull = world.skyPreset === 'stormy' ? 0.72 : 0.65;
    zenithColor = lerp3(zenithColor, dayZenith, stormPull * Math.max(0.25, dayFactor));
    horizonColor = lerp3(horizonColor, dayHorizon, stormPull * Math.max(0.25, dayFactor));
  }

  const nadirColor: [number, number, number] = [
    horizonColor[0] * 0.22,
    horizonColor[1] * 0.23,
    horizonColor[2] * 0.25,
  ];

  const baseCloudRgb = hexToLinearRgb(world.cloudColor);
  const cloudSkyShade = lerp3(
    [0.09, 0.12, 0.22],
    [1.0, 0.99, 0.97],
    dayFactor,
  );
  const cloudWarm = lerp3(cloudSkyShade, [1.0, 0.62, 0.36], twilightFactor * 0.7);
  const cloudTint: [number, number, number] = [
    baseCloudRgb[0] * cloudWarm[0],
    baseCloudRgb[1] * cloudWarm[1],
    baseCloudRgb[2] * cloudWarm[2],
  ];

  const ambientSkyColor = lerp3(zenithColor, horizonColor, 0.55);
  const ambientGroundColor: [number, number, number] = [
    horizonColor[0] * 0.28 + 0.03,
    horizonColor[1] * 0.26 + 0.03,
    horizonColor[2] * 0.26 + 0.04,
  ];
  const ambientIntensity =
    (0.18 + 0.55 * dayFactor + 0.16 * twilightFactor + 0.14 * moonVis) *
    preset.ambientBoost *
    world.environmentIntensity;

  const userFogLinear = hexToLinearRgb(world.fogColor);
  const fogAutoColor = lerp3(userFogLinear, horizonColor, 0.32);

  return {
    timeOfDay: hours,
    sunElevationDeg: sunElevDeg,
    sunAzimuthDeg: sunAzDeg,
    sunDirection: sunDir,
    sunColor,
    sunIntensity,
    moonDirection: moonDir,
    moonColor,
    moonIntensity,
    dominantDirection: normalize3(dominantDirection),
    dominantColor,
    dominantIntensity,
    zenithColor,
    horizonColor,
    nadirColor,
    ambientSkyColor,
    ambientGroundColor,
    ambientIntensity,
    dayFactor,
    twilightFactor,
    starVisibility,
    cloudAttenuation,
    cloudOffset: elapsedTimeSec * world.cloudSpeed * 0.04,
    cloudTint,
    fogEnabled: world.fogEnabled,
    fogColor: fogAutoColor,
    fogDensity: world.fogDensity,
    fogStart: world.fogStart,
    fogEnd: world.fogEnd,
    heightFog: world.heightFog,
  };
}

/**
 * Shared CPU sky + stars + FBM clouds evaluator used to generate offline HDRI
 * equirectangular panoramas AND verified deterministically in unit tests.
 */
export function evaluateProceduralSkyColor(
  dx: number,
  dy: number,
  dz: number,
  atmo: ComputedAtmosphereState,
  world: WorldSettings,
  includeSunDisc = true,
): [number, number, number] {
  const elev = clamp(dy, -1, 1);
  let skyR: number;
  let skyG: number;
  let skyB: number;

  if (elev >= 0) {
    const t = Math.pow(elev, 0.45);
    skyR = lerp(atmo.horizonColor[0], atmo.zenithColor[0], t);
    skyG = lerp(atmo.horizonColor[1], atmo.zenithColor[1], t);
    skyB = lerp(atmo.horizonColor[2], atmo.zenithColor[2], t);
  } else {
    const t = Math.pow(-elev, 0.55);
    skyR = lerp(atmo.horizonColor[0] * 0.65, atmo.nadirColor[0], t);
    skyG = lerp(atmo.horizonColor[1] * 0.65, atmo.nadirColor[1], t);
    skyB = lerp(atmo.horizonColor[2] * 0.65, atmo.nadirColor[2], t);
  }

  // Forward-scattering solar horizon glow
  const sunDot = dx * atmo.sunDirection[0] + dy * atmo.sunDirection[1] + dz * atmo.sunDirection[2];
  const sunGlow = Math.pow(Math.max(0, sunDot), 10) * (0.35 + atmo.twilightFactor * 0.75);
  const sunHaloVis = smoothstep(-6, 8, atmo.sunElevationDeg);
  skyR += atmo.sunColor[0] * sunGlow * sunHaloVis;
  skyG += atmo.sunColor[1] * sunGlow * sunHaloVis;
  skyB += atmo.sunColor[2] * sunGlow * sunHaloVis;

  // High-dynamic-range solar & lunar discs (triggers Bloom + sharp glossy specular highlights)
  if (includeSunDisc && atmo.sunDirection[1] > -0.04) {
    const sunDisc = smoothstep(0.9985, 0.9996, sunDot) * smoothstep(-2, 4, atmo.sunElevationDeg);
    const sunCore = 18.0 * atmo.cloudAttenuation;
    skyR += atmo.sunColor[0] * sunDisc * sunCore;
    skyG += atmo.sunColor[1] * sunDisc * sunCore;
    skyB += atmo.sunColor[2] * sunDisc * sunCore;
  }

  if (atmo.moonIntensity > 0.01 && atmo.moonDirection[1] > -0.02) {
    const moonDot = dx * atmo.moonDirection[0] + dy * atmo.moonDirection[1] + dz * atmo.moonDirection[2];
    const moonDisc = smoothstep(0.9988, 0.9995, moonDot);
    const moonHalo = Math.pow(Math.max(0, moonDot), 48) * 0.35;
    skyR += atmo.moonColor[0] * (moonDisc * 4.2 + moonHalo);
    skyG += atmo.moonColor[1] * (moonDisc * 4.2 + moonHalo);
    skyB += atmo.moonColor[2] * (moonDisc * 4.2 + moonHalo);
  }

  // Night procedural stars above horizon
  if (atmo.starVisibility > 0.01 && dy > 0.02) {
    const sx = Math.floor(dx * 170);
    const sy = Math.floor(dy * 170);
    const sz = Math.floor(dz * 170);
    const h = hash3(sx, sy, sz);
    const threshold = 1 - 0.0085 * world.starDensity;
    if (h > threshold) {
      const starB = ((h - threshold) / (1 - threshold)) * 2.8 * atmo.starVisibility * smoothstep(0.02, 0.25, dy);
      skyR += starB * 0.9;
      skyG += starB * 0.95;
      skyB += starB * 1.1;
    }
  }

  // Procedural layered clouds projected onto sky dome above horizon
  if (world.cloudsEnabled && world.cloudDensity > 0.01 && world.cloudCoverage > 0.01 && dy > 0.01) {
    const altitude = 1.15 + world.cloudAltitude * 2.4;
    const invY = altitude / Math.max(0.045, dy);
    const cx = dx * invY * 0.35 + atmo.cloudOffset;
    const cz = dz * invY * 0.35 + atmo.cloudOffset * 0.6;
    const n = fbm2(cx, cz);
    const covThreshold = 1 - world.cloudCoverage * 0.85;
    const cloudMask =
      smoothstep(covThreshold - 0.16, covThreshold + 0.24, n) *
      world.cloudDensity *
      smoothstep(0.01, 0.16, dy);

    const sunLightMix = 0.55 + 0.45 * Math.max(0, sunDot);
    const cr = atmo.cloudTint[0] * sunLightMix * (0.45 + 0.85 * atmo.dayFactor);
    const cg = atmo.cloudTint[1] * sunLightMix * (0.45 + 0.85 * atmo.dayFactor);
    const cb = atmo.cloudTint[2] * sunLightMix * (0.45 + 0.85 * atmo.dayFactor);

    skyR = lerp(skyR, cr, cloudMask);
    skyG = lerp(skyG, cg, cloudMask);
    skyB = lerp(skyB, cb, cloudMask);
  }

  const mult = world.environmentIntensity;
  return [skyR * mult, skyG * mult, skyB * mult];
}

/**
 * Shared distance + height fog transmittance (Beer-Lambert) used in tests & CPU renderer.
 */
export function applyDistanceAndHeightFog(
  radiance: [number, number, number],
  distance: number,
  originY: number,
  dirY: number,
  atmo: ComputedAtmosphereState,
): [number, number, number] {
  if (!atmo.fogEnabled || atmo.fogDensity <= 0) return radiance;
  if (distance <= atmo.fogStart) return radiance;

  const span = Math.max(1, atmo.fogEnd - atmo.fogStart);
  const distOver = Math.min(distance - atmo.fogStart, span * 4);
  const midY = originY + dirY * Math.min(distance, atmo.fogEnd) * 0.5;
  const heightAtten = Math.exp(-Math.max(0, midY) * atmo.heightFog * 0.38);
  const opticalDepth = atmo.fogDensity * distOver * (0.35 + 0.65 * heightAtten);
  const rangeFactor = smoothstep(atmo.fogStart, atmo.fogEnd, distance);
  const fogFactor = clamp01(1 - Math.exp(-opticalDepth) * (1 - rangeFactor * 0.45));

  return [
    lerp(radiance[0], atmo.fogColor[0], fogFactor),
    lerp(radiance[1], atmo.fogColor[1], fogFactor),
    lerp(radiance[2], atmo.fogColor[2], fogFactor),
  ];
}

const THREE_DEG2RAD = Math.PI / 180;

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerp3(
  a: [number, number, number],
  b: [number, number, number],
  t: number,
): [number, number, number] {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0 || 1));
  return t * t * (3 - 2 * t);
}

function normalize3(v: [number, number, number]): [number, number, number] {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

function hash3(x: number, y: number, z: number): number {
  const s = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453;
  return s - Math.floor(s);
}

function hash2(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function valueNoise2(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return lerp(lerp(a, b, ux), lerp(c, d, ux), uy);
}

function fbm2(x: number, y: number): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < 4; i++) {
    sum += amp * valueNoise2(x * freq, y * freq);
    freq *= 2.03;
    amp *= 0.5;
  }
  return sum;
}
