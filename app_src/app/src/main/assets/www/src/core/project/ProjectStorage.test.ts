import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createNewProject,
  LocalStorageProjectStorage,
  MemoryStorageBackend,
} from './ProjectStorage';

test('LocalStorageProjectStorage saves, lists, loads, and deletes projects', () => {
  const storage = new LocalStorageProjectStorage(new MemoryStorageBackend());

  const p1 = createNewProject('مشهد أول', 'studio-starter');
  const p2 = createNewProject('مشهد فارغ', 'empty');

  storage.saveProject(p1);
  storage.saveProject(p2);

  const list = storage.listProjects();
  assert.equal(list.length, 2);
  assert.equal(storage.getActiveProjectId(), p2.id);

  const loaded = storage.loadProject(p1.id);
  assert.ok(loaded);
  assert.equal(loaded.name, 'مشهد أول');
  assert.ok(loaded.scene.nodes.length >= 5);

  storage.deleteProject(p2.id);
  assert.equal(storage.listProjects().length, 1);
  assert.equal(storage.getActiveProjectId(), p1.id);
});

test('createNewProject pbr-calibration-test wires offline PBR textures and calibration HDRI', () => {
  const cal = createNewProject('Calibration Scene', 'pbr-calibration-test');
  assert.equal(cal.worldSettings?.environmentMode, 'hdri');
  assert.equal(cal.worldSettings?.uploadedHdriId, 'cal_studio_hdri');
  assert.equal(cal.worldSettings?.hdriRotation, 0);

  const floor = cal.scene.nodes.find((n) => n.id === 'cal_floor');
  assert.ok(floor?.material);
  assert.equal(floor.material.textures?.baseColor, 'cal_wood_albedo');
  assert.equal(floor.material.textures?.normal, 'cal_wood_normal');
  assert.equal(floor.material.textures?.roughness, 'cal_wood_roughness');
  assert.equal(floor.material.textures?.ao, 'cal_wood_ao');
  assert.equal(floor.material.textures?.height, 'cal_wood_height');
});
