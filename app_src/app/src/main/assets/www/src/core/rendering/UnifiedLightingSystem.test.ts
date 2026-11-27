import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_WORLD_SETTINGS, sanitizeWorldSettings } from '../world/WorldSettings';
import {
  buildEmissiveTriangleLightPack,
  computeUnifiedStudioFillBalance,
  EMISSIVE_TRI_TEXELS,
  linearRgbToHex,
  resolveUnifiedBackgroundState,
} from './UnifiedLightingSystem';
import type { TwoLevelBVH } from '../bvh/BVHBuilder';
import { applyHdrBloomAndToneMapFrame } from './TileAccumulationCore';
import { MAT_TEXELS } from './SceneBridge';

test('WorldSettings defaults to #808080 Neutral Gray background with independent Environment Lighting', () => {
  assert.equal(DEFAULT_WORLD_SETTINGS.backgroundColor, '#808080');
  assert.equal(DEFAULT_WORLD_SETTINGS.backgroundType, 'sky');
  assert.equal(DEFAULT_WORLD_SETTINGS.skyVisible, true);
  assert.equal(DEFAULT_WORLD_SETTINGS.environmentLightingEnabled, true);
  assert.equal(DEFAULT_WORLD_SETTINGS.backgroundBrightness, 1.0);
  assert.equal(DEFAULT_WORLD_SETTINGS.backgroundExposure, 1.0);

  const sanitized = sanitizeWorldSettings({
    backgroundColor: '2a1f3d',
    backgroundType: 'solid',
    skyVisible: false,
    environmentLightingEnabled: true,
    backgroundBrightness: 2.0,
    backgroundExposure: 1.5,
  });

  const bgState = resolveUnifiedBackgroundState(sanitized);
  assert.equal(bgState.showProceduralSky, false);
  assert.equal(bgState.rawHex, '#2A1F3D');
  assert.equal(bgState.envLightingEnabled, true);
  // Brightness (2.0) * Exposure (1.5) = 3.0 multiplier on linear color
  assert.ok(bgState.effectiveLinearRgb[0] > bgState.linearBaseRgb[0] * 2.9);

  // Environment fill remains active even when skyVisible is false
  const fill = computeUnifiedStudioFillBalance(true, bgState.envLightingEnabled, false);
  assert.equal(fill.enabled, true);
  assert.ok(fill.sunDirectScale > 0);
});

test('linearRgbToHex converts linear PBR RGB values to accurate sRGB HEX without darkening', () => {
  // Mid-linear ~0.2158 converts to ~0.50 sRGB (~#808080)
  const hex = linearRgbToHex([0.21586, 0.21586, 0.21586]);
  assert.equal(hex, '#808080');
  assert.equal(linearRgbToHex([1, 0, 0]), '#FF0000');
  assert.equal(linearRgbToHex([0, 0, 0]), '#000000');
});

test('buildEmissiveTriangleLightPack builds valid power CDF excluding non-emissive triangles', () => {
  const matData = new Float32Array(2 * MAT_TEXELS * 4);
  // Material 0: non-emissive (emissive RGB = 0)
  matData[0 * MAT_TEXELS * 4 + 0] = 0.8;
  // Material 1: bright emissive (RGB = [4, 2, 1])
  matData[1 * MAT_TEXELS * 4 + 8] = 4.0;
  matData[1 * MAT_TEXELS * 4 + 9] = 2.0;
  matData[1 * MAT_TEXELS * 4 + 10] = 1.0;

  const bvh: TwoLevelBVH = {
    blases: [
      {
        geometryKey: 'test_mesh',
        nodes: [{ min: [0, 0, 0], max: [2, 4, 0], leftFirst: 0, rightChild: -1, primCount: 2 }],
        localMin: [0, 0, 0],
        localMax: [2, 4, 0],
        orderedTriangles: [
          {
            p0: [0, 0, 0],
            p1: [1, 0, 0],
            p2: [0, 1, 0],
            n0: [0, 0, 1],
            n1: [0, 0, 1],
            n2: [0, 0, 1],
            uv0: [0, 0],
            uv1: [1, 0],
            uv2: [0, 1],
            materialIndex: 0,
            centroid: [0.33, 0.33, 0],
            min: [0, 0, 0],
            max: [1, 1, 0],
          },
          {
            p0: [0, 2, 0],
            p1: [2, 2, 0],
            p2: [0, 4, 0],
            n0: [0, 0, 1],
            n1: [0, 0, 1],
            n2: [0, 0, 1],
            uv0: [0, 0],
            uv1: [1, 0],
            uv2: [0, 1],
            materialIndex: 1,
            centroid: [0.66, 2.66, 0],
            min: [0, 2, 0],
            max: [2, 4, 0],
          },
        ],
      },
    ],
    blasMap: new Map([['test_mesh', 0]]),
    tlasNodes: [{ min: [0, 0, 0], max: [2, 4, 0], leftFirst: 0, rightChild: -1, primCount: 1 }],
    instances: [
      {
        instanceIndex: 0,
        nodeId: 'node_test',
        submeshIndex: -1,
        blasIndex: 0,
        blasRootNodeOffset: 0,
        blasTriOffset: 0,
        materialBaseOffset: 0,
        worldMatrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
        invWorldMatrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
        normalMatrix: [1, 0, 0, 0, 1, 0, 0, 0, 1],
        worldMin: [0, 0, 0],
        worldMax: [2, 4, 0],
      },
    ],
    totalTriangles: 2,
  };

  const pack = buildEmissiveTriangleLightPack(bvh, matData, MAT_TEXELS);
  assert.equal(pack.emissiveTriCount, 1);
  assert.ok(pack.emissiveTotalPower > 0);
  // Triangle area = 0.5 * 2 * 2 = 2.0
  assert.ok(Math.abs(pack.emissiveTriData[3] - 2.0) < 1e-5);
  // Last entry CDF upper bound must equal 1.0
  assert.equal(pack.emissiveTriData[EMISSIVE_TRI_TEXELS * 0 + 7], 1.0);
});

test('applyHdrBloomAndToneMapFrame adds soft multi-mip halo around HDR emitters when bloom is enabled', () => {
  const width = 16;
  const height = 16;
  const hdr = new Float32Array(width * height * 3);
  // Single bright 2x2 HDR emitter in center
  for (let y = 7; y <= 8; y++) {
    for (let x = 7; x <= 8; x++) {
      const idx = (y * width + x) * 3;
      hdr[idx] = 8.0;
      hdr[idx + 1] = 10.0;
      hdr[idx + 2] = 12.0;
    }
  }

  const withoutBloom = applyHdrBloomAndToneMapFrame(hdr, width, height, {
    exposure: 1.0,
    contrast: 1.0,
    gamma: 2.2,
    toneMappingMode: 2,
    denoiseStrength: 0,
    bloomEnabled: false,
    bloomIntensity: 0.8,
    bloomThreshold: 0.8,
    bloomRadius: 0.6,
  });

  const withBloom = applyHdrBloomAndToneMapFrame(hdr, width, height, {
    exposure: 1.0,
    contrast: 1.0,
    gamma: 2.2,
    toneMappingMode: 2,
    denoiseStrength: 0,
    bloomEnabled: true,
    bloomIntensity: 0.8,
    bloomThreshold: 0.8,
    bloomRadius: 0.6,
  });

  // Neighbor pixel (x=5, y=5) starts black without bloom and receives soft halo with bloom ON
  const neighborIdx = (5 * width + 5) * 4;
  assert.equal(withoutBloom[neighborIdx], 0);
  assert.ok(withBloom[neighborIdx + 2] > 0, 'Expected bloom halo on neighbor pixels');
});
