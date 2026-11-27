import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALL_SKY_PRESETS,
  DEFAULT_WORLD_SETTINGS,
  applySkyPresetToWorld,
  sanitizeWorldSettings,
} from './WorldSettings';
import {
  applyDistanceAndHeightFog,
  computeAtmosphereState,
  evaluateProceduralSkyColor,
} from './WorldAtmosphereSystem';

test('All 9 sky presets apply cleanly and sanitize bounds', () => {
  assert.equal(ALL_SKY_PRESETS.length, 9);

  for (const presetId of ALL_SKY_PRESETS) {
    const world = applySkyPresetToWorld(DEFAULT_WORLD_SETTINGS, presetId);
    assert.equal(world.environmentMode, 'sky');
    assert.equal(world.skyPreset, presetId);
    const atmo = computeAtmosphereState(world, 0);
    assert.ok(Number.isFinite(atmo.sunElevationDeg));
    assert.ok(atmo.dominantIntensity > 0);
    const sky = evaluateProceduralSkyColor(0, 0.6, -0.8, atmo, world, true);
    assert.ok(sky.every((c) => Number.isFinite(c) && c >= 0));
  }

  const clamped = sanitizeWorldSettings({
    timeOfDay: 27.5,
    hdriRotation: -45,
    fogStart: 80,
    fogEnd: 20,
    fogDensity: 0.9,
  });
  assert.equal(clamped.timeOfDay, 3.5);
  assert.equal(clamped.hdriRotation, 315);
  assert.ok(clamped.fogEnd > clamped.fogStart);
  assert.equal(clamped.fogDensity, 0.15);
});

test('Day & Night cycle tracks solar elevation, twilight, stars, and cloud attenuation', () => {
  const noonWorld = sanitizeWorldSettings({
    ...DEFAULT_WORLD_SETTINGS,
    dayNightEnabled: true,
    timeOfDay: 12.0,
    cloudsEnabled: false,
  });
  const midnightWorld = sanitizeWorldSettings({
    ...DEFAULT_WORLD_SETTINGS,
    dayNightEnabled: true,
    timeOfDay: 0.0,
    starDensity: 0.9,
    cloudsEnabled: false,
  });
  const sunsetWorld = sanitizeWorldSettings({
    ...DEFAULT_WORLD_SETTINGS,
    dayNightEnabled: true,
    timeOfDay: 18.2,
    cloudsEnabled: false,
  });

  const noon = computeAtmosphereState(noonWorld);
  const midnight = computeAtmosphereState(midnightWorld);
  const sunset = computeAtmosphereState(sunsetWorld);

  assert.ok(noon.sunElevationDeg > 35);
  assert.ok(noon.dayFactor > 0.9);
  assert.equal(noon.starVisibility, 0);

  assert.ok(midnight.sunElevationDeg < -10);
  assert.equal(midnight.dayFactor, 0);
  assert.ok(midnight.starVisibility > 0.5);
  assert.ok(midnight.moonIntensity > midnight.sunIntensity);

  assert.ok(sunset.twilightFactor > noon.twilightFactor);
  assert.ok(sunset.sunColor[0] > sunset.sunColor[2]);

  const overcastAtNoon = computeAtmosphereState({
    ...noonWorld,
    cloudsEnabled: true,
    cloudDensity: 0.95,
    cloudCoverage: 0.95,
  });
  assert.ok(overcastAtNoon.cloudAttenuation < 0.5);
  assert.ok(overcastAtNoon.sunIntensity < noon.sunIntensity);
});

test('Depth and Height Fog scales transmittance with distance and elevation', () => {
  const world = sanitizeWorldSettings({
    ...DEFAULT_WORLD_SETTINGS,
    fogEnabled: true,
    fogDensity: 0.05,
    fogColor: '#94A3B8',
    fogStart: 5,
    fogEnd: 60,
    heightFog: 0.85,
  });
  const atmo = computeAtmosphereState(world);

  const near = applyDistanceAndHeightFog([1, 0.2, 0.1], 3, 1, 0, atmo);
  assert.deepEqual(near, [1, 0.2, 0.1]);

  const lowFar = applyDistanceAndHeightFog([1, 0.2, 0.1], 55, 0.5, 0, atmo);
  const highFar = applyDistanceAndHeightFog([1, 0.2, 0.1], 55, 18, 0.4, atmo);

  // Farther low-altitude points absorb much more fog tint than high-altitude rays
  assert.ok(lowFar[0] < 1);
  assert.ok(lowFar[2] > 0.15);
  assert.ok(highFar[0] > lowFar[0]);
});
