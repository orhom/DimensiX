import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampRepeatSlider,
  computeLockedUvScale,
  formatRepeatDisplay,
  REPEAT_MAX,
  REPEAT_MIN,
  sanitizeRepeatValue,
  SLIDER_REPEAT_MAX,
  SLIDER_REPEAT_MIN,
} from './TextureTilingMath';
import { SceneGraphManager } from '../scene/SceneGraphManager';
import { createTemplateScene } from '../project/ProjectStorage';
import {
  LocalStorageProjectStorage,
  MemoryStorageBackend,
  createNewProject,
} from '../project/ProjectStorage';
import { PbrTextureRegistry } from '../assets/PbrTextureRegistry';
import {
  collectPathTracerMaterialsAndAtlas,
  MAT_TEXELS,
} from './SceneBridge';
import {
  applySkyPresetToWorld,
  DEFAULT_WORLD_SETTINGS,
  sanitizeWorldSettings,
} from '../world/WorldSettings';

test('TextureTilingMath supports 1, 10, 100, 200+ manual repeat values while clamping slider track visually to [0.1, 10]', () => {
  assert.equal(sanitizeRepeatValue(1), 1);
  assert.equal(sanitizeRepeatValue(10), 10);
  assert.equal(sanitizeRepeatValue(100), 100);
  assert.equal(sanitizeRepeatValue(200), 200);
  assert.equal(sanitizeRepeatValue(2500), 2500);
  assert.equal(sanitizeRepeatValue(999999), REPEAT_MAX);
  assert.equal(sanitizeRepeatValue(0.0001), REPEAT_MIN);
  assert.equal(sanitizeRepeatValue(-5, 3), 3);
  assert.equal(sanitizeRepeatValue(Number.NaN, 2), 2);

  assert.equal(clampRepeatSlider(1), 1);
  assert.equal(clampRepeatSlider(10), SLIDER_REPEAT_MAX);
  assert.equal(clampRepeatSlider(200), SLIDER_REPEAT_MAX);
  assert.equal(clampRepeatSlider(0.02), SLIDER_REPEAT_MIN);

  assert.equal(formatRepeatDisplay(200), '200');
  assert.equal(formatRepeatDisplay(2.5), '2.5');
});

test('computeLockedUvScale preserves proportional U/V when Lock Aspect is ON and decouples U/V when OFF', () => {
  // Symmetric 1:1 -> changing U to 200 updates both U and V to 200
  const lockedSquare = computeLockedUvScale({ x: 1, y: 1 }, 'x', 200, true);
  assert.deepEqual(lockedSquare, { x: 200, y: 200 });

  // Non-square 3:1 aspect (U=6, V=2) -> changing U to 12 keeps ratio (V=4)
  const lockedRect = computeLockedUvScale({ x: 6, y: 2 }, 'x', 12, true);
  assert.deepEqual(lockedRect, { x: 12, y: 4 });

  // Unlocked -> independent U=6 and V=2
  const unlockedU = computeLockedUvScale({ x: 1, y: 1 }, 'x', 6, false);
  assert.deepEqual(unlockedU, { x: 6, y: 1 });
  const unlockedV = computeLockedUvScale(unlockedU, 'y', 2, false);
  assert.deepEqual(unlockedV, { x: 6, y: 2 });
});

test('SceneGraphManager.updateMaterial stores unclamped uvScale (100, 200+) and independent U/V', () => {
  const mgr = new SceneGraphManager(createTemplateScene('pbr-calibration-test'));
  const cube = mgr.getNode('cal_wood_box');
  assert.ok(cube);

  const updated200 = mgr.updateMaterial('cal_wood_box', {
    uvScale: { x: 200, y: 200 },
    uvLockAspect: true,
  });
  assert.ok(updated200?.material);
  assert.deepEqual(updated200.material.uvScale, { x: 200, y: 200 });
  assert.equal(updated200.material.uvLockAspect, true);

  const updatedRect = mgr.updateMaterial('cal_wood_box', {
    uvScale: { x: 6, y: 2 },
    uvLockAspect: false,
  });
  assert.ok(updatedRect?.material);
  assert.deepEqual(updatedRect.material.uvScale, { x: 6, y: 2 });
  assert.equal(updatedRect.material.uvLockAspect, false);
});

test('collectPathTracerMaterialsAndAtlas packs uvScale and all connected PBR texture slots accurately', () => {
  const texReg = new PbrTextureRegistry();
  const px = new Uint8Array(4 * 4 * 4).fill(180);
  texReg.registerRawRgba('tex_base', 'base.png', 4, 4, px);
  texReg.registerRawRgba('tex_norm', 'norm.png', 4, 4, px);
  texReg.registerRawRgba('tex_rough', 'rough.png', 4, 4, px);
  texReg.registerRawRgba('tex_ao', 'ao.png', 4, 4, px);
  texReg.registerRawRgba('tex_height', 'height.png', 4, 4, px);

  const mgr = new SceneGraphManager({
    selectedId: 'box_1',
    selectedSubmeshIndex: null,
    nodes: [
      {
        id: 'box_1',
        name: 'TiledBox',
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
          color: '#FFFFFF',
          roughness: 1,
          metalness: 0,
          wireframe: false,
          uvScale: { x: 150, y: 42 },
          uvOffset: { x: 0.25, y: -0.5 },
          uvLockAspect: false,
          textures: {
            baseColor: 'tex_base',
            normal: 'tex_norm',
            roughness: 'tex_rough',
            ao: 'tex_ao',
            height: 'tex_height',
          },
        },
      },
    ],
  });

  const packed = collectPathTracerMaterialsAndAtlas(mgr.getSnapshot(), null, texReg);
  assert.equal(packed.materialCount, 1);
  assert.equal(packed.textureCount, 5);

  const base = 0 * MAT_TEXELS * 4;
  // M3: baseColorSlot, normalSlot, roughnessSlot, metalnessSlot
  assert.equal(packed.materialsData[base + 12], 0);
  assert.equal(packed.materialsData[base + 13], 1);
  assert.equal(packed.materialsData[base + 14], 2);
  assert.equal(packed.materialsData[base + 15], -1);
  // M4: aoSlot, heightSlot, opacitySlot, emissiveSlot
  assert.equal(packed.materialsData[base + 16], 3);
  assert.equal(packed.materialsData[base + 17], 4);
  // M7: uvScale.xy, uvOffset.xy
  assert.equal(packed.materialsData[base + 28], 150);
  assert.equal(packed.materialsData[base + 29], 42);
  assert.equal(packed.materialsData[base + 30], 0.25);
  assert.equal(packed.materialsData[base + 31], -0.5);
});

test('WorldSettings and LocalStorageProjectStorage preserve skyVisible, environmentLightingEnabled, backgroundColor, uploadedHdriId, and uvScale', () => {
  const initialWorld = sanitizeWorldSettings({
    environmentMode: 'hdri',
    hdriSourceType: 'hdr',
    uploadedHdriId: 'custom_hdri_studio',
    uploadedHdriName: 'Studio.hdr',
    uploadedHdriIsHdr: true,
    skyVisible: false,
    environmentLightingEnabled: true,
    backgroundColor: '#000000',
  });

  assert.equal(initialWorld.skyVisible, false);
  assert.equal(initialWorld.environmentLightingEnabled, true);
  assert.equal(initialWorld.backgroundColor, '#000000');
  assert.equal(initialWorld.uploadedHdriId, 'custom_hdri_studio');

  // Switching preset should keep skyVisible / envLighting / backgroundColor / uploadedHdriId intact
  const afterPreset = applySkyPresetToWorld(initialWorld, 'sunset');
  assert.equal(afterPreset.skyVisible, false);
  assert.equal(afterPreset.environmentLightingEnabled, true);
  assert.equal(afterPreset.backgroundColor, '#000000');
  assert.equal(afterPreset.uploadedHdriId, 'custom_hdri_studio');

  // Persistence round-trip
  const backend = new MemoryStorageBackend();
  const storage = new LocalStorageProjectStorage(backend);
  const proj = createNewProject('Tiling & Sky Verify', 'pbr-calibration-test');
  const mgr = new SceneGraphManager(proj.scene);
  mgr.updateMaterial('cal_wood_box', {
    uvScale: { x: 100, y: 25 },
    uvLockAspect: false,
  });

  const saved = storage.saveProject({
    ...proj,
    scene: mgr.getSnapshot(),
    worldSettings: {
      ...(proj.worldSettings ?? DEFAULT_WORLD_SETTINGS),
      skyVisible: false,
      environmentLightingEnabled: true,
      backgroundColor: '#000000',
    },
  });

  const reloaded = storage.loadProject(saved.id);
  assert.ok(reloaded);
  const reloadedCube = reloaded.scene.nodes.find((n) => n.id === 'cal_wood_box');
  assert.deepEqual(reloadedCube?.material?.uvScale, { x: 100, y: 25 });
  assert.equal(reloadedCube?.material?.uvLockAspect, false);
  assert.equal(reloaded.worldSettings?.skyVisible, false);
  assert.equal(reloaded.worldSettings?.environmentLightingEnabled, true);
  assert.equal(reloaded.worldSettings?.backgroundColor, '#000000');
  assert.ok(reloaded.worldSettings?.uploadedHdriId);
});
