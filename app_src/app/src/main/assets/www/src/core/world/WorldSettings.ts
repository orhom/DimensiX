export type SkyPresetId =
  | 'clear_blue'
  | 'sunset'
  | 'sunrise'
  | 'cloudy'
  | 'overcast'
  | 'night'
  | 'moonlight'
  | 'stormy'
  | 'golden_hour';

export type WorldEnvironmentMode = 'sky' | 'hdri';
export type WorldBackgroundType = 'sky' | 'solid';
export type HdriSourceType = 'preset' | 'hdr' | 'exr' | 'ldr';

export interface WorldSettings {
  environmentMode: WorldEnvironmentMode;
  skyPreset: SkyPresetId;
  skyVisible: boolean;
  backgroundType: WorldBackgroundType;
  environmentLightingEnabled: boolean;
  backgroundColor: string;
  backgroundBrightness: number; // 0..4
  backgroundExposure: number; // 0.1..4
  hdriSourceType: HdriSourceType;
  uploadedHdriId: string | null;
  uploadedHdriName: string;
  uploadedHdriIsHdr: boolean;
  hdriRotation: number; // 0..360 deg
  environmentIntensity: number; // 0..4
  worldExposure: number; // 0.4..2.4

  // Dynamic Day & Night Cycle
  dayNightEnabled: boolean;
  timeOfDay: number; // 0..24 hours
  dayOfYear: number; // 1..365
  autoCycle: boolean;
  cycleSpeed: number; // 0.1..5
  sunIntensityMultiplier: number; // 0..3
  moonIntensityMultiplier: number; // 0..3
  starDensity: number; // 0..1

  // Clouds
  cloudsEnabled: boolean;
  cloudDensity: number; // 0..1
  cloudCoverage: number; // 0..1
  cloudSpeed: number; // 0..3
  cloudAltitude: number; // 0.1..1
  cloudColor: string;

  // Depth & Height Fog
  fogEnabled: boolean;
  fogDensity: number; // 0..0.15
  fogColor: string;
  fogStart: number; // 0..100 m
  fogEnd: number; // 5..250 m
  heightFog: number; // 0..1
}

export const ALL_SKY_PRESETS: readonly SkyPresetId[] = [
  'clear_blue',
  'sunset',
  'sunrise',
  'cloudy',
  'overcast',
  'night',
  'moonlight',
  'stormy',
  'golden_hour',
];

export const SKY_PRESET_DEFAULTS: Record<
  SkyPresetId,
  {
    timeOfDay: number;
    sunIntensityMultiplier: number;
    moonIntensityMultiplier: number;
    starDensity: number;
    cloudsEnabled: boolean;
    cloudDensity: number;
    cloudCoverage: number;
    cloudColor: string;
    fogEnabled: boolean;
    fogDensity: number;
    fogColor: string;
    environmentIntensity: number;
    zenithTint: [number, number, number];
    horizonTint: [number, number, number];
    ambientBoost: number;
  }
> = {
  clear_blue: {
    timeOfDay: 13.5,
    sunIntensityMultiplier: 1.15,
    moonIntensityMultiplier: 0.7,
    starDensity: 0.65,
    cloudsEnabled: true,
    cloudDensity: 0.25,
    cloudCoverage: 0.28,
    cloudColor: '#FFFFFF',
    fogEnabled: false,
    fogDensity: 0.012,
    fogColor: '#C8E0F8',
    environmentIntensity: 1.05,
    zenithTint: [0.16, 0.44, 0.88],
    horizonTint: [0.62, 0.82, 0.98],
    ambientBoost: 1.0,
  },
  sunset: {
    timeOfDay: 18.35,
    sunIntensityMultiplier: 1.25,
    moonIntensityMultiplier: 0.8,
    starDensity: 0.55,
    cloudsEnabled: true,
    cloudDensity: 0.48,
    cloudCoverage: 0.46,
    cloudColor: '#FDBA74',
    fogEnabled: true,
    fogDensity: 0.016,
    fogColor: '#F59E7A',
    environmentIntensity: 1.1,
    zenithTint: [0.22, 0.24, 0.52],
    horizonTint: [0.98, 0.48, 0.24],
    ambientBoost: 1.05,
  },
  sunrise: {
    timeOfDay: 6.15,
    sunIntensityMultiplier: 1.15,
    moonIntensityMultiplier: 0.7,
    starDensity: 0.5,
    cloudsEnabled: true,
    cloudDensity: 0.42,
    cloudCoverage: 0.42,
    cloudColor: '#FDE68A',
    fogEnabled: true,
    fogDensity: 0.018,
    fogColor: '#F6C29D',
    environmentIntensity: 1.0,
    zenithTint: [0.24, 0.36, 0.68],
    horizonTint: [0.98, 0.68, 0.46],
    ambientBoost: 1.0,
  },
  cloudy: {
    timeOfDay: 11.5,
    sunIntensityMultiplier: 0.9,
    moonIntensityMultiplier: 0.6,
    starDensity: 0.3,
    cloudsEnabled: true,
    cloudDensity: 0.72,
    cloudCoverage: 0.68,
    cloudColor: '#E2E8F0',
    fogEnabled: true,
    fogDensity: 0.014,
    fogColor: '#CBD5E1',
    environmentIntensity: 0.95,
    zenithTint: [0.34, 0.46, 0.66],
    horizonTint: [0.72, 0.79, 0.88],
    ambientBoost: 1.1,
  },
  overcast: {
    timeOfDay: 12.0,
    sunIntensityMultiplier: 0.45,
    moonIntensityMultiplier: 0.4,
    starDensity: 0.15,
    cloudsEnabled: true,
    cloudDensity: 0.92,
    cloudCoverage: 0.9,
    cloudColor: '#CBD5E1',
    fogEnabled: true,
    fogDensity: 0.025,
    fogColor: '#94A3B8',
    environmentIntensity: 0.85,
    zenithTint: [0.46, 0.52, 0.59],
    horizonTint: [0.68, 0.73, 0.78],
    ambientBoost: 1.2,
  },
  night: {
    timeOfDay: 23.25,
    sunIntensityMultiplier: 1.0,
    moonIntensityMultiplier: 0.95,
    starDensity: 0.92,
    cloudsEnabled: true,
    cloudDensity: 0.22,
    cloudCoverage: 0.25,
    cloudColor: '#334155',
    fogEnabled: true,
    fogDensity: 0.012,
    fogColor: '#0F172A',
    environmentIntensity: 0.85,
    zenithTint: [0.02, 0.035, 0.09],
    horizonTint: [0.06, 0.1, 0.2],
    ambientBoost: 0.7,
  },
  moonlight: {
    timeOfDay: 1.5,
    sunIntensityMultiplier: 1.0,
    moonIntensityMultiplier: 1.65,
    starDensity: 0.85,
    cloudsEnabled: true,
    cloudDensity: 0.36,
    cloudCoverage: 0.35,
    cloudColor: '#64748B',
    fogEnabled: true,
    fogDensity: 0.016,
    fogColor: '#1E293B',
    environmentIntensity: 1.0,
    zenithTint: [0.04, 0.08, 0.18],
    horizonTint: [0.12, 0.2, 0.34],
    ambientBoost: 0.95,
  },
  stormy: {
    timeOfDay: 16.0,
    sunIntensityMultiplier: 0.35,
    moonIntensityMultiplier: 0.4,
    starDensity: 0.1,
    cloudsEnabled: true,
    cloudDensity: 0.96,
    cloudCoverage: 0.94,
    cloudColor: '#475569',
    fogEnabled: true,
    fogDensity: 0.034,
    fogColor: '#334155',
    environmentIntensity: 0.78,
    zenithTint: [0.12, 0.16, 0.24],
    horizonTint: [0.24, 0.3, 0.38],
    ambientBoost: 0.9,
  },
  golden_hour: {
    timeOfDay: 17.45,
    sunIntensityMultiplier: 1.35,
    moonIntensityMultiplier: 0.75,
    starDensity: 0.45,
    cloudsEnabled: true,
    cloudDensity: 0.38,
    cloudCoverage: 0.36,
    cloudColor: '#FDE047',
    fogEnabled: true,
    fogDensity: 0.013,
    fogColor: '#FCD34D',
    environmentIntensity: 1.15,
    zenithTint: [0.2, 0.36, 0.7],
    horizonTint: [0.99, 0.66, 0.32],
    ambientBoost: 1.08,
  },
};

export const DEFAULT_WORLD_SETTINGS: WorldSettings = {
  environmentMode: 'sky',
  skyPreset: 'clear_blue',
  skyVisible: true,
  backgroundType: 'sky',
  environmentLightingEnabled: true,
  backgroundColor: '#808080',
  backgroundBrightness: 1.0,
  backgroundExposure: 1.0,
  hdriSourceType: 'preset',
  uploadedHdriId: null,
  uploadedHdriName: '',
  uploadedHdriIsHdr: false,
  hdriRotation: 0,
  environmentIntensity: 1.0,
  worldExposure: 1.0,

  dayNightEnabled: true,
  timeOfDay: 14.5,
  dayOfYear: 172,
  autoCycle: false,
  cycleSpeed: 0.6,
  sunIntensityMultiplier: 1.1,
  moonIntensityMultiplier: 0.9,
  starDensity: 0.65,

  cloudsEnabled: true,
  cloudDensity: 0.32,
  cloudCoverage: 0.35,
  cloudSpeed: 0.35,
  cloudAltitude: 0.52,
  cloudColor: '#FFFFFF',

  fogEnabled: false,
  fogDensity: 0.015,
  fogColor: '#CBD5E1',
  fogStart: 12,
  fogEnd: 95,
  heightFog: 0.35,
};

export function sanitizeWorldSettings(raw?: Partial<WorldSettings> | null): WorldSettings {
  const merged: WorldSettings = {
    ...DEFAULT_WORLD_SETTINGS,
    ...(raw ?? {}),
  };

  const presetValid = ALL_SKY_PRESETS.includes(merged.skyPreset)
    ? merged.skyPreset
    : DEFAULT_WORLD_SETTINGS.skyPreset;

  const fogStart = clamp(round2(merged.fogStart), 0, 120);
  const fogEnd = Math.max(fogStart + 4, clamp(round2(merged.fogEnd), 5, 300));

  return {
    ...merged,
    environmentMode: merged.environmentMode === 'hdri' ? 'hdri' : 'sky',
    skyPreset: presetValid,
    skyVisible: merged.skyVisible !== false,
    backgroundType: merged.backgroundType === 'solid' ? 'solid' : 'sky',
    environmentLightingEnabled: merged.environmentLightingEnabled !== false,
    backgroundColor: normalizeBackgroundHex(merged.backgroundColor, '#808080'),
    backgroundBrightness: clamp(round2(merged.backgroundBrightness), 0, 4),
    backgroundExposure: clamp(round2(merged.backgroundExposure), 0.1, 4),
    hdriRotation: ((merged.hdriRotation % 360) + 360) % 360,
    environmentIntensity: clamp(round2(merged.environmentIntensity), 0, 4),
    worldExposure: clamp(round2(merged.worldExposure), 0.4, 2.4),
    timeOfDay: wrapHours(merged.timeOfDay),
    dayOfYear: Math.round(clamp(merged.dayOfYear, 1, 365)),
    cycleSpeed: clamp(round2(merged.cycleSpeed), 0.1, 5),
    sunIntensityMultiplier: clamp(round2(merged.sunIntensityMultiplier), 0, 3),
    moonIntensityMultiplier: clamp(round2(merged.moonIntensityMultiplier), 0, 3),
    starDensity: clamp(round2(merged.starDensity), 0, 1),
    cloudDensity: clamp(round2(merged.cloudDensity), 0, 1),
    cloudCoverage: clamp(round2(merged.cloudCoverage), 0, 1),
    cloudSpeed: clamp(round2(merged.cloudSpeed), 0, 3),
    cloudAltitude: clamp(round2(merged.cloudAltitude), 0.1, 1),
    cloudColor: normalizeHex(merged.cloudColor, '#FFFFFF'),
    fogDensity: clamp(Number(merged.fogDensity.toFixed(4)), 0, 0.15),
    fogColor: normalizeHex(merged.fogColor, '#CBD5E1'),
    fogStart,
    fogEnd,
    heightFog: clamp(round2(merged.heightFog), 0, 1),
  };
}

export function applySkyPresetToWorld(
  current: WorldSettings,
  presetId: SkyPresetId,
): WorldSettings {
  const cfg = SKY_PRESET_DEFAULTS[presetId];
  return sanitizeWorldSettings({
    ...current,
    environmentMode: 'sky',
    skyPreset: presetId,
    hdriSourceType: 'preset',
    dayNightEnabled: true,
    timeOfDay: cfg.timeOfDay,
    sunIntensityMultiplier: cfg.sunIntensityMultiplier,
    moonIntensityMultiplier: cfg.moonIntensityMultiplier,
    starDensity: cfg.starDensity,
    cloudsEnabled: cfg.cloudsEnabled,
    cloudDensity: cfg.cloudDensity,
    cloudCoverage: cfg.cloudCoverage,
    cloudColor: cfg.cloudColor,
    fogEnabled: cfg.fogEnabled,
    fogDensity: cfg.fogDensity,
    fogColor: cfg.fogColor,
    environmentIntensity: cfg.environmentIntensity,
  });
}

function wrapHours(h: number): number {
  if (!Number.isFinite(h)) return 14.5;
  const wrapped = ((h % 24) + 24) % 24;
  return Math.round(wrapped * 100) / 100;
}

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.min(max, Math.max(min, v));
}

function round2(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.round(v * 100) / 100;
}

export function normalizeBackgroundHex(hex: string | undefined, fallback = '#808080'): string {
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
  return fallback;
}

function normalizeHex(hex: string | undefined, fallback: string): string {
  if (typeof hex === 'string' && /^#[0-9a-fA-F]{6}$/.test(hex)) {
    return hex.toUpperCase();
  }
  return fallback;
}
