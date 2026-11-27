import test from 'node:test';
import assert from 'node:assert/strict';
import { SceneGraphManager } from './SceneGraphManager';
import { ALL_PBR_TEXTURE_SLOTS } from './SceneNode';

test('SceneGraphManager adds, selects, transforms, and undoes/redoes nodes', () => {
  const manager = new SceneGraphManager();

  const cube = manager.addNode('box', 'Hero Cube');
  assert.equal(manager.getNodes().length, 1);
  assert.equal(manager.getSelectedId(), cube.id);
  assert.equal(manager.canUndo(), true);

  manager.updateTransform(cube.id, { position: { x: 2.5, y: 1 } });
  assert.equal(manager.getNode(cube.id)?.transform.position.x, 2.5);

  const undone = manager.undo();
  assert.ok(undone);
  assert.equal(manager.getNode(cube.id)?.transform.position.x, 0);
  assert.equal(manager.canRedo(), true);

  const redone = manager.redo();
  assert.ok(redone);
  assert.equal(manager.getNode(cube.id)?.transform.position.x, 2.5);
});

test('SceneGraphManager prevents cyclic reparenting and cascades subtree removal', () => {
  const manager = new SceneGraphManager();
  const parent = manager.addNode('group', 'Rig');
  const child = manager.addNode('sphere', 'Joint', { parentId: parent.id });

  // Attempt to make parent a child of its own child
  const cyclic = manager.reparentNode(parent.id, child.id);
  assert.equal(cyclic, false);

  // Removing parent removes child too
  const removed = manager.removeNode(parent.id);
  assert.deepEqual(removed.sort(), [child.id, parent.id].sort());
  assert.equal(manager.getNodes().length, 0);
});

test('SceneGraphManager duplicates subtrees with fresh IDs and updates material/light', () => {
  const manager = new SceneGraphManager();
  const group = manager.addNode('group', 'Cluster');
  const orb = manager.addNode('sphere', 'Orb', { parentId: group.id });
  manager.updateMaterial(orb.id, { color: '#22D3EE', roughness: 0.15 });

  const copyGroup = manager.duplicateNode(group.id);
  assert.ok(copyGroup);
  assert.notEqual(copyGroup.id, group.id);
  assert.equal(manager.getNodes().length, 4);

  const copiedOrb = manager.getChildren(copyGroup.id)[0];
  assert.ok(copiedOrb);
  assert.notEqual(copiedOrb.id, orb.id);
  assert.equal(copiedOrb.material?.color, '#22D3EE');
});

test('SceneGraphManager manages all 9 PBR texture slots, UV scale/offset, scalars, and model material restore', () => {
  const manager = new SceneGraphManager();
  const cube = manager.addNode('box', 'PBR Cube');

  const texPatch: Record<string, string> = {};
  for (const slot of ALL_PBR_TEXTURE_SLOTS) {
    texPatch[slot] = `tex_${slot}`;
  }
  manager.updateMaterial(cube.id, {
    textures: texPatch,
    uvScale: { x: 2.5, y: 3.0 },
    uvOffset: { x: 0.25, y: -0.5 },
    opacity: 0.85,
    normalStrength: 1.8,
    aoIntensity: 1.4,
    heightScale: 0.12,
    specularIntensity: 0.9,
    specularColor: '#38BDF8',
  });

  const updated = manager.getNode(cube.id)!;
  for (const slot of ALL_PBR_TEXTURE_SLOTS) {
    assert.equal(updated.material?.textures?.[slot], `tex_${slot}`);
  }
  assert.deepEqual(updated.material?.uvScale, { x: 2.5, y: 3.0 });
  assert.deepEqual(updated.material?.uvOffset, { x: 0.25, y: -0.5 });
  assert.equal(updated.material?.opacity, 0.85);
  assert.equal(updated.material?.normalStrength, 1.8);
  assert.equal(updated.material?.aoIntensity, 1.4);
  assert.equal(updated.material?.heightScale, 0.12);
  assert.equal(updated.material?.specularIntensity, 0.9);
  assert.equal(updated.material?.specularColor, '#38BDF8');

  // Remove one slot cleanly
  manager.updateMaterial(cube.id, { textures: { normal: '' } });
  const afterRemove = manager.getNode(cube.id)!;
  assert.equal(afterRemove.material?.textures?.normal, undefined);
  assert.equal(afterRemove.material?.textures?.baseColor, 'tex_baseColor');

  // Undo restores normal texture
  manager.undo();
  assert.equal(manager.getNode(cube.id)?.material?.textures?.normal, 'tex_normal');

  // Imported model keeps useSubmeshMaterials: true until scalar edit, then can restore
  const model = manager.addNode('model', 'Imported Artifact', {
    modelAsset: {
      assetId: 'asset_1',
      fileName: 'artifact.glb',
      format: 'glb',
      meshCount: 2,
      triangleCount: 1200,
      partNames: ['Body', 'Trim'],
    },
  });
  assert.equal(model.material?.useSubmeshMaterials, true);

  manager.updateMaterial(model.id, { textures: { baseColor: 'tex_baseColor' } });
  assert.equal(
    manager.getNode(model.id)?.material?.useSubmeshMaterials,
    true,
    'Texture overlay alone keeps submesh material properties intact',
  );

  manager.updateMaterial(model.id, { roughness: 0.12 });
  assert.equal(
    manager.getNode(model.id)?.material?.useSubmeshMaterials,
    false,
    'Scalar edit overrides model submesh materials',
  );

  manager.updateMaterial(model.id, { useSubmeshMaterials: true, textures: { baseColor: '' } });
  assert.equal(manager.getNode(model.id)?.material?.useSubmeshMaterials, true);
  assert.equal(manager.getNode(model.id)?.material?.textures?.baseColor, undefined);
});

test('SceneGraphManager supports independent submesh material overrides and atomic script batches', () => {
  const manager = new SceneGraphManager();
  const model = manager.addNode('model', 'Hero Glb', {
    modelAsset: {
      assetId: 'asset_hero',
      fileName: 'hero.glb',
      format: 'glb',
      meshCount: 3,
      triangleCount: 900,
      partNames: ['Chassis', 'Core', 'Halo'],
    },
  });

  manager.selectNode(model.id, 1);
  assert.equal(manager.getSelectedSubmeshIndex(), 1);

  manager.updateSubmeshMaterial(
    model.id,
    1,
    { emissive: '#38BDF8', emissiveIntensity: 3.5, roughness: 0.1 },
    true,
    { color: '#CCCCCC', roughness: 0.4, metalness: 0.6 },
  );
  const edited = manager.getNode(model.id)!;
  assert.equal(edited.submeshMaterials?.[1]?.emissive, '#38BDF8');
  assert.equal(edited.submeshMaterials?.[1]?.emissiveIntensity, 3.5);
  assert.equal(edited.submeshMaterials?.[1]?.metalness, 0.6);

  // Restore submesh default removes override cleanly
  manager.restoreSubmeshMaterial(model.id, 1);
  assert.equal(manager.getNode(model.id)?.submeshMaterials, undefined);

  // Apply multi-node script batch in a single undo checkpoint
  const texMap = new Map<string, string>([['tmp_tex_1', 'real_tex_1']]);
  const batchResult = manager.applyScriptBatch(
    [
      { type: 'createNode', tempId: 'g1', nodeType: 'group', name: 'Script Group' },
      {
        type: 'createNode',
        tempId: 'c1',
        nodeType: 'box',
        name: 'Tower Slab',
        parentTempId: 'g1',
        position: { x: 0, y: 1, z: 0 },
        material: { color: '#38BDF8', emissive: '#38BDF8', emissiveIntensity: 2.0 },
      },
      {
        type: 'assignProceduralTexture',
        targetTempId: 'c1',
        slot: 'baseColor',
        tempTexId: 'tmp_tex_1',
      },
    ],
    texMap,
  );
  assert.equal(batchResult.createdIds.length, 2);
  assert.equal(manager.getNodes().length, 3);
  const generatedCube = manager.getNode(batchResult.createdIds[1])!;
  assert.equal(generatedCube.isScriptGenerated, true);
  assert.equal(generatedCube.parentId, batchResult.createdIds[0]);
  assert.equal(generatedCube.material?.textures?.baseColor, 'real_tex_1');

  // Single Undo reverts entire batch atomically
  manager.undo();
  assert.equal(manager.getNodes().length, 1);

  // Redo brings entire batch back, and clearScriptGenerated removes generated nodes
  manager.redo();
  assert.equal(manager.getNodes().length, 3);
  const cleared = manager.clearScriptGenerated();
  assert.equal(cleared, 2);
  assert.equal(manager.getNodes().length, 1);
});
