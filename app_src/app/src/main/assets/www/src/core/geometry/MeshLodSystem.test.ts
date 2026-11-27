import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  buildMeshLodSet,
  countGeometryTriangles,
  disposeMeshLodSet,
  ensureGeometryUv2,
} from './MeshLodSystem';

test('MeshLodSystem builds 3 strictly monotonic LOD tiers without mutating original geometry', () => {
  const sphere = new THREE.SphereGeometry(1, 36, 24);
  const origPosCount = sphere.getAttribute('position').count;
  const origIndexCount = sphere.getIndex()!.count;
  const origTris = countGeometryTriangles(sphere);
  assert.ok(origTris > 500, `Expected high-poly sphere, got ${origTris} tris`);

  // Strip uv2 initially to verify ensureGeometryUv2 adds it
  sphere.deleteAttribute('uv2');
  assert.equal(sphere.getAttribute('uv2'), undefined);

  const lodSet = buildMeshLodSet('test_sphere', sphere);

  assert.equal(lodSet.isSimplifiable, true);
  assert.equal(lodSet.original, sphere);
  assert.ok(sphere.getAttribute('uv2') !== undefined, 'Expected uv2 to be populated');
  assert.equal(sphere.getAttribute('position').count, origPosCount);
  assert.equal(sphere.getIndex()!.count, origIndexCount);
  assert.equal(lodSet.triangleCounts[2], origTris);
  assert.ok(
    lodSet.triangleCounts[0] < lodSet.triangleCounts[1],
    `Expected LOD0 (${lodSet.triangleCounts[0]}) < LOD1 (${lodSet.triangleCounts[1]})`,
  );
  assert.ok(
    lodSet.triangleCounts[1] < lodSet.triangleCounts[2],
    `Expected LOD1 (${lodSet.triangleCounts[1]}) < Original (${lodSet.triangleCounts[2]})`,
  );

  disposeMeshLodSet(lodSet);
});

test('MeshLodSystem preserves all multi-submesh parts without dropping any material group', () => {
  const torus = new THREE.TorusKnotGeometry(1, 0.3, 64, 12);
  const totalIndices = torus.getIndex()!.count;
  const third = Math.floor(totalIndices / 9) * 3;
  const submeshes = [
    { startIndex: 0, count: third, materialIndex: 0 },
    { startIndex: third, count: third, materialIndex: 1 },
    { startIndex: third * 2, count: totalIndices - third * 2, materialIndex: 2 },
  ];

  const lodSet = buildMeshLodSet('multi_part', torus, submeshes);

  assert.equal(lodSet.lod0Submeshes?.length, 3, 'LOD0 should keep all 3 submeshes');
  assert.equal(lodSet.lod1Submeshes?.length, 3, 'LOD1 should keep all 3 submeshes');
  assert.deepEqual(
    lodSet.lod0Submeshes?.map((s) => s.materialIndex),
    [0, 1, 2],
  );
  assert.deepEqual(
    lodSet.lod1Submeshes?.map((s) => s.materialIndex),
    [0, 1, 2],
  );

  disposeMeshLodSet(lodSet);
});

test('ensureGeometryUv2 mirrors uv to uv2 cleanly', () => {
  const box = new THREE.BoxGeometry(1, 1, 1);
  box.deleteAttribute('uv2');
  ensureGeometryUv2(box);
  assert.equal(box.getAttribute('uv2'), box.getAttribute('uv'));
});
