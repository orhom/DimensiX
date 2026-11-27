import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMaterialDiagnostics,
  getSlotColorSpace,
  sanitizeImportedEmissive,
  validateImportedMaterialDescriptor,
} from './MaterialValidation';
import { ModelAssetRegistry } from './ModelAssetRegistry';
import { parseModelFromBuffer } from './ModelImporter';
import { PbrTextureRegistry } from './PbrTextureRegistry';
import { buildShowcaseGlbBuffer } from './SampleGlbGenerator';
import { SceneGraphManager } from '../scene/SceneGraphManager';
import { createDefaultNode } from '../scene/SceneNode';
import { collectPathTracerMaterialsAndAtlas, MAT_TEXELS } from '../rendering/SceneBridge';

test('sanitizeImportedEmissive prevents non-emissive or unlit imported materials from glowing', () => {
  // 1. Standard non-emissive with [0,0,0] and intensity 1
  const cleanZero = sanitizeImportedEmissive([0, 0, 0], 1, { hasEmissiveMap: true });
  assert.deepEqual(cleanZero.emissive, [0, 0, 0]);
  assert.equal(cleanZero.wasSanitized, false);

  // 2. Unlit material (MeshBasicMaterial) with non-zero color must NOT emit light
  const unlit = sanitizeImportedEmissive([1, 0.8, 0.5], 1, { isUnlit: true });
  assert.deepEqual(unlit.emissive, [0, 0, 0]);
  assert.equal(unlit.wasSanitized, true);

  // 3. Emissive color present with intensity 0 stays zero
  const zeroInt = sanitizeImportedEmissive([1, 1, 1], 0, { hasEmissiveMap: true });
  assert.deepEqual(zeroInt.emissive, [0, 0, 0]);

  // 4. Genuine emissive scales accurately
  const realEm = sanitizeImportedEmissive([0.2, 0.5, 1.0], 2.5);
  assert.deepEqual(realEm.emissive, [0.5, 1.25, 2.5]);
});

test('validateImportedMaterialDescriptor and buildMaterialDiagnostics report validation issues and texture debug info', () => {
  const texReg = new PbrTextureRegistry();
  const px = new Uint8Array(2 * 2 * 4).fill(200);
  texReg.registerRawRgba('tex_base', 'albedo.png', 2, 2, px);
  texReg.registerRawRgba('tex_em', 'emissive_mask.png', 2, 2, px);

  const assetTexMap = new Map([['tex_base', { width: 2, height: 2, name: 'albedo.png' }]]);
  const issues = validateImportedMaterialDescriptor(
    {
      color: [0.6, 0.3, 0.1],
      roughness: 0.45,
      metalness: 0.1,
      transmission: 0,
      ior: 1.5,
      emissive: [0, 0, 0],
      opacity: 1,
      specularIntensity: 0.5,
      specularColor: [1, 1, 1],
      normalStrength: 1,
      aoIntensity: 1,
      heightScale: 0.04,
      doubleSided: false,
      uvScale: [1, 1],
      uvOffset: [0, 0],
      textureId: 'tex_base',
      textures: {
        baseColor: 'tex_base',
        normal: 'tex_missing_normal',
        emissive: 'tex_em',
      },
    },
    assetTexMap,
    0,
  );

  assert.ok(issues.some((i) => i.code === 'EMISSIVE_MAP_ZERO_INTENSITY'));
  assert.ok(issues.some((i) => i.code === 'MISSING_TEXTURE' && i.slot === 'normal'));

  assert.equal(getSlotColorSpace('baseColor'), 'sRGB');
  assert.equal(getSlotColorSpace('emissive'), 'sRGB');
  assert.equal(getSlotColorSpace('normal'), 'Linear');
  assert.equal(getSlotColorSpace('roughness'), 'Linear');
  assert.equal(getSlotColorSpace('ao'), 'Linear');

  const modelNode = createDefaultNode('model', 'model_diag', 'Diagnostic Model', {
    modelAsset: {
      assetId: 'asset_diag',
      fileName: 'diag.glb',
      format: 'glb',
      meshCount: 1,
      triangleCount: 12,
      partNames: ['Body'],
    },
  });
  modelNode.material!.textures = { baseColor: 'tex_base', normal: 'user_missing_norm' };
  const report = buildMaterialDiagnostics({
    node: modelNode,
    submeshIndex: null,
    asset: null,
    textureRegistry: texReg,
  });

  const baseEntry = report.textureSlots.find((s) => s.slot === 'baseColor');
  const normEntry = report.textureSlots.find((s) => s.slot === 'normal');
  assert.equal(baseEntry?.loadStatus, 'loaded');
  assert.equal(baseEntry?.colorSpace, 'sRGB');
  assert.equal(baseEntry?.width, 2);
  assert.equal(normEntry?.loadStatus, 'missing');
  assert.equal(normEntry?.colorSpace, 'Linear');
});

test('Editing roughness or single PBR texture on an imported model preserves original submesh colors & sibling textures instead of turning white', async () => {
  const modelReg = new ModelAssetRegistry();
  const showcaseAsset = await parseModelFromBuffer(
    buildShowcaseGlbBuffer(),
    'precision_artifact.glb',
    { assetId: 'showcase_glb_artifact' },
  );
  modelReg.register(showcaseAsset);

  const texReg = new PbrTextureRegistry();
  const px = new Uint8Array(2 * 2 * 4).fill(128);
  texReg.registerRawRgba('user_rough_tex', 'custom_rough.png', 2, 2, px);

  const glbNode = createDefaultNode('model', 'glb_node', 'Precision Artifact', {
    modelAsset: {
      assetId: showcaseAsset.assetId,
      fileName: showcaseAsset.fileName,
      format: showcaseAsset.format,
      meshCount: showcaseAsset.parts.length,
      triangleCount: showcaseAsset.triangleCount,
      partNames: showcaseAsset.parts.map((p) => p.name),
    },
  });

  const mgr = new SceneGraphManager({
    nodes: [glbNode],
    selectedId: glbNode.id,
    selectedSubmeshIndex: null,
  });

  // 1. Update ONLY roughness on the full model
  mgr.updateMaterial(glbNode.id, { roughness: 0.85 });
  const nodeAfterRough = mgr.getNode(glbNode.id)!;
  assert.equal(nodeAfterRough.material?.overriddenFields?.roughness, true);
  assert.equal(nodeAfterRough.material?.overriddenFields?.color, undefined);
  assert.equal(nodeAfterRough.material?.overriddenFields?.emissiveIntensity, undefined);

  // 2. Also upload ONLY a roughness texture on the model
  mgr.updateMaterial(glbNode.id, {
    textures: { roughness: 'user_rough_tex' },
  });

  const packed = collectPathTracerMaterialsAndAtlas(mgr.getSnapshot(), modelReg, texReg);
  // Showcase GLB has 3 colored parts (Brass Base, Titanium Collar, Faceted Spire)
  assert.equal(packed.materialCount, 3);

  const part0ExpectedColor = showcaseAsset.parts[0].materials[0].color;
  const part1ExpectedColor = showcaseAsset.parts[1].materials[0].color;

  // Submesh colors MUST match original imported colors, NOT #FFFFFF [1,1,1]!
  assert.ok(Math.abs(packed.materialsData[0 * MAT_TEXELS * 4 + 0] - part0ExpectedColor[0]) < 0.02);
  assert.ok(Math.abs(packed.materialsData[0 * MAT_TEXELS * 4 + 1] - part0ExpectedColor[1]) < 0.02);
  assert.ok(Math.abs(packed.materialsData[1 * MAT_TEXELS * 4 + 0] - part1ExpectedColor[0]) < 0.02);

  // Roughness WAS overridden to 0.85 while zero emissive was preserved
  assert.ok(Math.abs(packed.materialsData[0 * MAT_TEXELS * 4 + 3] - 0.85) < 1e-4);
  assert.equal(packed.materialsData[0 * MAT_TEXELS * 4 + 8], 0);
  assert.equal(packed.materialsData[0 * MAT_TEXELS * 4 + 9], 0);
  assert.equal(packed.materialsData[0 * MAT_TEXELS * 4 + 10], 0);
});
