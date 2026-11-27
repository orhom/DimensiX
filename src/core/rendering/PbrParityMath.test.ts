import test from 'node:test';
import assert from 'node:assert/strict';
import {
  acesFilmicStepHillRgb,
  computeMaterialF0Rgb,
  equirectUvFromDir,
  linearToSrgbChannel,
  resampleRgbaBilinear,
  srgbToLinearChannel,
} from './PbrColorMath';
import { buildEquirectangularEnvCdf } from '../world/WorldEnvironmentLibrary';
import { buildPackedSceneForPathTracer, PrimitiveGeometryCache } from './SceneBridge';
import type { SceneSnapshot } from '../scene/SceneNode';

test('IEC 61966-2-1 sRGB EOTF and OETF round-trip accurately including piecewise region', () => {
  const samples = [0, 0.01, 0.04045, 0.1, 0.25, 0.5, 0.73, 1.0];
  for (const s of samples) {
    const lin = srgbToLinearChannel(s);
    const back = linearToSrgbChannel(lin);
    assert.ok(Math.abs(back - s) < 1e-6, `round-trip failed for ${s}: got ${back}`);
  }
  assert.ok(Math.abs(srgbToLinearChannel(0.04045) - 0.04045 / 12.92) < 1e-7);
  assert.ok(Math.abs(srgbToLinearChannel(0.5) - 0.21404114) < 1e-6);
});

test('Stephen Hill ACES Filmic maps 0 to 0, preserves monotonicity, and compresses highlights without clipping', () => {
  const [r0, g0, b0] = acesFilmicStepHillRgb(0, 0, 0, 1.0);
  assert.ok(Math.max(r0, g0, b0) < 1e-6);

  const [r1, g1, b1] = acesFilmicStepHillRgb(1.0, 0.5, 0.2, 1.0);
  const [r5, g5, b5] = acesFilmicStepHillRgb(5.0, 2.5, 1.0, 1.0);
  assert.ok(r1 > 0 && r1 < 1);
  assert.ok(r5 > r1 && r5 < 1.0);
  assert.ok(g5 > g1 && b5 > b1);
  assert.ok(r5 > g5 && g5 > b5);
});

test('computeMaterialF0Rgb matches Three.js MeshPhysicalMaterial IOR and metalness formula', () => {
  // Dielectric IOR 1.5, specularIntensity 1.0 => ((0.5/2.5)^2) = 0.04
  const [f0r, f0g, f0b] = computeMaterialF0Rgb([0.8, 0.2, 0.1], 0, 1.5, 1.0, [1, 1, 1]);
  assert.ok(Math.abs(f0r - 0.04) < 1e-6);
  assert.ok(Math.abs(f0g - 0.04) < 1e-6);
  assert.ok(Math.abs(f0b - 0.04) < 1e-6);

  // Dielectric IOR 1.5, specularIntensity 0.5 (default) => 0.02
  const [halfR] = computeMaterialF0Rgb([0.8, 0.2, 0.1], 0, 1.5, 0.5, [1, 1, 1]);
  assert.ok(Math.abs(halfR - 0.02) < 1e-6);

  // Pure metalness 1.0 => equals albedo
  const [mr, mg, mb] = computeMaterialF0Rgb([0.9, 0.7, 0.2], 1.0, 1.5, 0.5, [1, 1, 1]);
  assert.ok(Math.abs(mr - 0.9) < 1e-6);
  assert.ok(Math.abs(mg - 0.7) < 1e-6);
  assert.ok(Math.abs(mb - 0.2) < 1e-6);
});

test('equirectUvFromDir rotates azimuth by 0.25 UV units per 90 deg and preserves v polarity', () => {
  const [u0, v0] = equirectUvFromDir(1, 0, 0, 0);
  const [u90, v90] = equirectUvFromDir(1, 0, 0, Math.PI / 2);
  assert.ok(Math.abs(u0 - 0.5) < 1e-6);
  assert.ok(Math.abs(v0 - 0.5) < 1e-6);
  assert.ok(Math.abs(u90 - 0.75) < 1e-6);
  assert.ok(Math.abs(v90 - 0.5) < 1e-6);

  const [, vTop] = equirectUvFromDir(0, 1, 0, 0);
  const [, vBot] = equirectUvFromDir(0, -1, 0, 0);
  assert.ok(Math.abs(vTop - 1.0) < 1e-6);
  assert.ok(Math.abs(vBot - 0.0) < 1e-6);
});

test('resampleRgbaBilinear preserves image polarity and interpolates smoothly', () => {
  // 2x2 top-down: top row red/green, bottom row blue/white
  const src = new Uint8Array([
    255, 0, 0, 255,   0, 255, 0, 255,
    0, 0, 255, 255,   255, 255, 255, 255,
  ]);
  const flipped = resampleRgbaBilinear(src, 2, 2, 2, 2, true);
  // Bottom-up row 0 should correspond to old bottom row (blue, white)
  assert.equal(flipped[0], 0);
  assert.equal(flipped[2], 255);
  assert.equal(flipped[4], 255);
  assert.equal(flipped[5], 255);

  // Upsampled 4x4 should match corner pixels closely
  const upsampled = resampleRgbaBilinear(src, 2, 2, 4, 4, false);
  assert.equal(upsampled.length, 4 * 4 * 4);
  assert.equal(upsampled[0], 255);
  assert.equal(upsampled[1], 0);
});

test('buildEquirectangularEnvCdf produces monotonic CDFs, unit solid-angle integral, and hotspot peak', () => {
  const srcW = 64;
  const srcH = 32;
  const hdr = new Float32Array(srcW * srcH * 4);
  for (let y = 0; y < srcH; y++) {
    for (let x = 0; x < srcW; x++) {
      const i = (y * srcW + x) * 4;
      const isHot = x >= 28 && x <= 32 && y >= 14 && y <= 18;
      const val = isHot ? 25.0 : 0.1;
      hdr[i + 0] = val;
      hdr[i + 1] = val;
      hdr[i + 2] = val;
      hdr[i + 3] = 1.0;
    }
  }

  const outW = 64;
  const outH = 32;
  const cdf = buildEquirectangularEnvCdf(hdr, srcW, srcH, outW, outH);
  assert.equal(cdf.tableHeight, outH + 1);

  // Check marginal CDF monotonicity and final value 1.0
  let prevMarg = -1;
  for (let y = 0; y < outH; y++) {
    const val = cdf.rgbaFloat32[(outH * outW + y) * 4];
    assert.ok(val >= prevMarg, `marginal CDF non-monotonic at row ${y}`);
    prevMarg = val;
  }
  assert.ok(Math.abs(prevMarg - 1.0) < 1e-5);

  // Check conditional CDF monotonicity and solid-angle integral = 1.0
  let solidAngleIntegral = 0;
  const du = 1 / outW;
  const dv = 1 / outH;
  for (let y = 0; y < outH; y++) {
    const v = (y + 0.5) / outH;
    const sinTheta = Math.max(1e-4, Math.sin((1 - v) * Math.PI));
    const dOmega = 2 * Math.PI * Math.PI * sinTheta * du * dv;
    let prevCond = -1;
    for (let x = 0; x < outW; x++) {
      const idx = (y * outW + x) * 4;
      const cond = cdf.rgbaFloat32[idx];
      const pdf = cdf.rgbaFloat32[idx + 1];
      assert.ok(cond >= prevCond, `conditional CDF non-monotonic at (${x},${y})`);
      prevCond = cond;
      solidAngleIntegral += pdf * dOmega;
    }
    assert.ok(Math.abs(prevCond - 1.0) < 1e-4);
  }
  assert.ok(
    Math.abs(solidAngleIntegral - 1.0) < 1e-3,
    `solid-angle integral expected ~1.0, got ${solidAngleIntegral}`,
  );

  const hotPdf = cdf.rgbaFloat32[(16 * outW + 30) * 4 + 1];
  const coldPdf = cdf.rgbaFloat32[(16 * outW + 4) * 4 + 1];
  assert.ok(hotPdf > coldPdf * 50, `hotspot pdf (${hotPdf}) should dominate cold (${coldPdf})`);
});

test('buildPackedSceneForPathTracer keeps all triangles of BoxGeometry at localMaterialIndex 0', () => {
  const snapshot: SceneSnapshot = {
    selectedId: 'box_node',
    selectedSubmeshIndex: null,
    nodes: [
      {
        id: 'box_node',
        name: 'TestBox',
        type: 'box',
        parentId: null,
        visible: true,
        locked: false,
        transform: {
          position: { x: 0, y: 0.5, z: 0 },
          rotation: { x: 0, y: 0, z: 0 },
          scale: { x: 1, y: 1, z: 1 },
        },
        material: {
          color: '#ffffff',
          roughness: 0.5,
          metalness: 0,
          wireframe: false,
        },
      },
      {
        id: 'emissive_node',
        name: 'EmissiveNeighbor',
        type: 'sphere',
        parentId: null,
        visible: true,
        locked: false,
        transform: {
          position: { x: 2, y: 0.5, z: 0 },
          rotation: { x: 0, y: 0, z: 0 },
          scale: { x: 1, y: 1, z: 1 },
        },
        material: {
          color: '#00ffff',
          roughness: 0.2,
          metalness: 0,
          wireframe: false,
          emissive: '#00ffff',
          emissiveIntensity: 3,
        },
      },
    ],
  };

  const cache = new PrimitiveGeometryCache();
  try {
    const packed = buildPackedSceneForPathTracer(snapshot, null, cache);
    const totalTris = packed.gpuBvh.totalUniqueTriangles;
    assert.ok(totalTris > 0);
    for (let t = 0; t < totalTris; t++) {
      const localMatIdx = packed.gpuBvh.triData[t * 28 + 24];
      assert.equal(localMatIdx, 0, `triangle ${t} leaked localMaterialIndex ${localMatIdx}`);
    }
  } finally {
    cache.dispose();
  }
});
