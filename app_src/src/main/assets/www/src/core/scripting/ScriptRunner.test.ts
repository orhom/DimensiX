import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { BUILTIN_SCRIPT_PRESETS } from './ScriptPresets';
import { SCRIPT_MAX_COMMANDS, validateScriptCommands } from './ScriptRunner';
import type { ScriptCommand, ScriptProceduralTexturePayload } from './ScriptTypes';

test('validateScriptCommands enforces array payload and max command cap', () => {
  const invalid = validateScriptCommands(null as unknown as ScriptCommand[]);
  assert.equal(invalid.valid, false);

  const valid = validateScriptCommands([
    { type: 'createNode', tempId: 'n1', nodeType: 'box' },
  ]);
  assert.equal(valid.valid, true);
  assert.equal(valid.commands.length, 1);

  const huge: ScriptCommand[] = Array.from({ length: SCRIPT_MAX_COMMANDS + 10 }, (_, i) => ({
    type: 'createNode',
    tempId: `n_${i}`,
    nodeType: 'box',
  }));
  const overLimit = validateScriptCommands(huge);
  assert.equal(overLimit.valid, false);
  assert.equal(overLimit.commands.length, SCRIPT_MAX_COMMANDS);
});

test('All built-in procedural script presets compile and emit valid command batches', () => {
  assert.equal(BUILTIN_SCRIPT_PRESETS.length, 3);

  for (const preset of BUILTIN_SCRIPT_PRESETS) {
    const commands: ScriptCommand[] = [];
    const textures: ScriptProceduralTexturePayload[] = [];
    const logs: string[] = [];
    let seq = 0;

    const makeHandle = (tempId: string) => ({
      id: tempId,
      setMaterial(mat: Record<string, unknown>) {
        commands.push({ type: 'updateMaterial', targetTempId: tempId, material: mat });
        return this;
      },
      setTexture(slot: 'baseColor', texId: string) {
        commands.push({ type: 'assignProceduralTexture', targetTempId: tempId, slot, tempTexId: texId });
        return this;
      },
    });

    const addShape = (nodeType: 'box' | 'sphere' | 'cylinder' | 'cone' | 'torus' | 'plane' | 'group', opts: Record<string, unknown> = {}) => {
      const tempId = `t_${++seq}`;
      const parentTempId =
        typeof opts.parent === 'string'
          ? opts.parent
          : opts.parent && typeof (opts.parent as { id?: string }).id === 'string'
            ? (opts.parent as { id: string }).id
            : null;
      commands.push({
        type: 'createNode',
        tempId,
        nodeType,
        name: typeof opts.name === 'string' ? opts.name : undefined,
        parentTempId,
        position: opts.position as { x?: number; y?: number; z?: number },
        rotation: opts.rotation as { x?: number; y?: number; z?: number },
        scale: opts.scale as { x?: number; y?: number; z?: number },
        material: {
          color: typeof opts.color === 'string' ? opts.color : undefined,
          roughness: typeof opts.roughness === 'number' ? opts.roughness : undefined,
          metalness: typeof opts.metalness === 'number' ? opts.metalness : undefined,
          emissive: typeof opts.emissive === 'string' ? opts.emissive : undefined,
          emissiveIntensity:
            typeof opts.emissiveIntensity === 'number' ? opts.emissiveIntensity : undefined,
        },
      });
      return makeHandle(tempId);
    };

    const sandboxDimensiX = {
      createGroup: (o?: Record<string, unknown>) => addShape('group', o),
      createCube: (o?: Record<string, unknown>) => addShape('box', o),
      createSphere: (o?: Record<string, unknown>) => addShape('sphere', o),
      createCylinder: (o?: Record<string, unknown>) => addShape('cylinder', o),
      createCone: (o?: Record<string, unknown>) => addShape('cone', o),
      createTorus: (o?: Record<string, unknown>) => addShape('torus', o),
      createPlane: (o?: Record<string, unknown>) => addShape('plane', o),
      createLight: (o: Record<string, unknown>) => {
        const tempId = `t_${++seq}`;
        commands.push({
          type: 'createNode',
          tempId,
          nodeType: (o.lightType as 'pointLight') ?? 'pointLight',
          name: typeof o.name === 'string' ? o.name : undefined,
          position: o.position as { x?: number; y?: number; z?: number },
          light: {
            color: typeof o.color === 'string' ? o.color : undefined,
            intensity: typeof o.intensity === 'number' ? o.intensity : undefined,
            distance: typeof o.distance === 'number' ? o.distance : undefined,
          },
        });
        return makeHandle(tempId);
      },
      createProceduralTexture: (o: { name?: string; size?: number }) => {
        const tempTexId = `tex_${++seq}`;
        const size = o.size ?? 64;
        textures.push({
          tempTexId,
          name: o.name ?? 'Procedural',
          width: size,
          height: size,
          rgba: new Uint8Array(size * size * 4),
        });
        return tempTexId;
      },
      log: (msg: string) => logs.push(String(msg)),
    };

    const fn = vm.runInNewContext(`(function(DimensiX){ "use strict"; ${preset.code} })`);
    fn(sandboxDimensiX);

    const checked = validateScriptCommands(commands);
    assert.equal(checked.valid, true, `Preset ${preset.id} must validate`);
    assert.ok(commands.length >= 8, `Preset ${preset.id} should create multiple elements`);
    assert.ok(logs.length >= 1, `Preset ${preset.id} should emit a summary log`);
  }
});
