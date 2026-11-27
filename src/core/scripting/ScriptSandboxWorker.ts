import type { MaterialData, NodeType, PbrTextureSlotKey, Vec3 } from '../scene/SceneNode';
import type {
  ScriptCommand,
  ScriptLogEntry,
  ScriptProceduralTexturePayload,
} from './ScriptTypes';

const MAX_COMMANDS = 1500;
const MAX_TEXTURES = 16;

interface WorkerRunRequest {
  requestId: string;
  code: string;
}

interface NodeCreateOptions {
  name?: string;
  parent?: { tempId: string } | string | null;
  position?: Partial<Vec3>;
  rotation?: Partial<Vec3>;
  scale?: Partial<Vec3>;
  color?: string;
  roughness?: number;
  metalness?: number;
  transmission?: number;
  ior?: number;
  emissive?: string;
  emissiveIntensity?: number;
  opacity?: number;
  uvScale?: { x: number; y: number };
  uvOffset?: { x: number; y: number };
}

interface LightCreateOptions extends NodeCreateOptions {
  lightType?: 'pointLight' | 'directionalLight' | 'spotLight' | 'areaLight';
  intensity?: number;
  distance?: number;
  width?: number;
  height?: number;
  angle?: number;
  penumbra?: number;
}

interface ProceduralTexOptions {
  name?: string;
  pattern?: 'checker' | 'grid' | 'stripes' | 'brick' | 'noise' | 'marble';
  size?: number;
  colorA?: string;
  colorB?: string;
  pixelFn?: (u: number, v: number) => [number, number, number, number?];
}

function parseHexRgba(hex: string | undefined, fallback: [number, number, number]): [number, number, number] {
  if (!hex || !/^#[0-9a-fA-F]{6}$/.test(hex)) return fallback;
  const c = hex.slice(1);
  return [
    parseInt(c.slice(0, 2), 16),
    parseInt(c.slice(2, 4), 16),
    parseInt(c.slice(4, 6), 16),
  ];
}

function synthesizeProceduralTexture(
  tempTexId: string,
  opts: ProceduralTexOptions,
): ScriptProceduralTexturePayload {
  const size = Math.max(16, Math.min(256, Math.round(opts.size ?? 128)));
  const rgba = new Uint8Array(size * size * 4);
  const cA = parseHexRgba(opts.colorA, [30, 41, 59]);
  const cB = parseHexRgba(opts.colorB, [56, 189, 248]);
  const pattern = opts.pattern ?? 'checker';

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = (y * size + x) * 4;

      if (typeof opts.pixelFn === 'function') {
        const res = opts.pixelFn(u, v);
        rgba[idx + 0] = Math.max(0, Math.min(255, Math.round(res?.[0] ?? 255)));
        rgba[idx + 1] = Math.max(0, Math.min(255, Math.round(res?.[1] ?? 255)));
        rgba[idx + 2] = Math.max(0, Math.min(255, Math.round(res?.[2] ?? 255)));
        rgba[idx + 3] = Math.max(0, Math.min(255, Math.round(res?.[3] ?? 255)));
        continue;
      }

      let t = 0;
      if (pattern === 'checker') {
        const cx = Math.floor(u * 4);
        const cy = Math.floor(v * 4);
        t = (cx + cy) % 2 === 0 ? 0 : 1;
      } else if (pattern === 'grid') {
        const gx = (u * 8) % 1;
        const gy = (v * 8) % 1;
        t = gx < 0.08 || gy < 0.08 ? 1 : 0;
      } else if (pattern === 'stripes') {
        t = Math.floor(u * 8) % 2 === 0 ? 0 : 1;
      } else if (pattern === 'brick') {
        const row = Math.floor(v * 6);
        const offsetU = (u * 3 + (row % 2) * 0.5) % 1;
        const localV = (v * 6) % 1;
        t = offsetU < 0.06 || localV < 0.1 ? 1 : 0;
      } else if (pattern === 'marble') {
        const n = Math.sin((u * 6 + Math.sin(v * 8) * 0.6) * Math.PI);
        t = 0.5 + 0.5 * n;
      } else {
        const h = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
        t = h - Math.floor(h);
      }

      rgba[idx + 0] = Math.round(cA[0] + (cB[0] - cA[0]) * t);
      rgba[idx + 1] = Math.round(cA[1] + (cB[1] - cA[1]) * t);
      rgba[idx + 2] = Math.round(cA[2] + (cB[2] - cA[2]) * t);
      rgba[idx + 3] = 255;
    }
  }

  return {
    tempTexId,
    name: opts.name?.trim() || `script_${pattern}.png`,
    width: size,
    height: size,
    rgba,
  };
}

function executeInIsolatedScope(code: string): {
  commands: ScriptCommand[];
  textures: ScriptProceduralTexturePayload[];
  logs: ScriptLogEntry[];
} {
  const commands: ScriptCommand[] = [];
  const textures: ScriptProceduralTexturePayload[] = [];
  const logs: ScriptLogEntry[] = [];
  let nodeCounter = 1;
  let texCounter = 1;

  const pushCommand = (cmd: ScriptCommand) => {
    if (commands.length >= MAX_COMMANDS) {
      throw new Error(`Script exceeded maximum command limit (${MAX_COMMANDS}).`);
    }
    commands.push(cmd);
  };

  const resolveParent = (parent: { tempId: string } | string | null | undefined): string | null => {
    if (!parent) return null;
    if (typeof parent === 'string') return parent;
    return parent.tempId ?? null;
  };

  const createHandle = (tempId: string) => ({
    tempId,
    setPosition(x: number, y: number, z: number) {
      pushCommand({ type: 'updateTransform', targetTempId: tempId, position: { x, y, z } });
      return this;
    },
    setRotation(x: number, y: number, z: number) {
      pushCommand({ type: 'updateTransform', targetTempId: tempId, rotation: { x, y, z } });
      return this;
    },
    setScale(x: number, y: number, z: number) {
      pushCommand({ type: 'updateTransform', targetTempId: tempId, scale: { x, y, z } });
      return this;
    },
    setColor(color: string) {
      pushCommand({ type: 'updateMaterial', targetTempId: tempId, material: { color } });
      return this;
    },
    setGlow(emissive: string, emissiveIntensity: number) {
      pushCommand({
        type: 'updateMaterial',
        targetTempId: tempId,
        material: { emissive, emissiveIntensity },
      });
      return this;
    },
    setMaterial(material: Partial<MaterialData>) {
      pushCommand({ type: 'updateMaterial', targetTempId: tempId, material });
      return this;
    },
    setTexture(slot: PbrTextureSlotKey, texHandle: { tempTexId: string } | string) {
      const tempTexId = typeof texHandle === 'string' ? texHandle : texHandle.tempTexId;
      pushCommand({ type: 'assignProceduralTexture', targetTempId: tempId, slot, tempTexId });
      return this;
    },
  });

  const spawnNode = (nodeType: NodeType, opts: NodeCreateOptions = {}) => {
    const tempId = `tmp_node_${nodeCounter++}`;
    pushCommand({
      type: 'createNode',
      tempId,
      nodeType,
      name: opts.name,
      parentTempId: resolveParent(opts.parent),
      position: opts.position,
      rotation: opts.rotation,
      scale: opts.scale,
      material: {
        color: opts.color,
        roughness: opts.roughness,
        metalness: opts.metalness,
        transmission: opts.transmission,
        ior: opts.ior,
        emissive: opts.emissive,
        emissiveIntensity: opts.emissiveIntensity,
        opacity: opts.opacity,
        uvScale: opts.uvScale,
        uvOffset: opts.uvOffset,
      },
    });
    return createHandle(tempId);
  };

  const DimensiX = {
    createCube: (opts?: NodeCreateOptions) => spawnNode('box', opts),
    createBox: (opts?: NodeCreateOptions) => spawnNode('box', opts),
    createSphere: (opts?: NodeCreateOptions) => spawnNode('sphere', opts),
    createCylinder: (opts?: NodeCreateOptions) => spawnNode('cylinder', opts),
    createCone: (opts?: NodeCreateOptions) => spawnNode('cone', opts),
    createTorus: (opts?: NodeCreateOptions) => spawnNode('torus', opts),
    createPlane: (opts?: NodeCreateOptions) => spawnNode('plane', opts),
    createGroup: (opts?: NodeCreateOptions) => spawnNode('group', opts),
    createLight: (opts: LightCreateOptions = {}) => {
      const tempId = `tmp_node_${nodeCounter++}`;
      const lightType = opts.lightType ?? 'pointLight';
      pushCommand({
        type: 'createNode',
        tempId,
        nodeType: lightType,
        name: opts.name,
        parentTempId: resolveParent(opts.parent),
        position: opts.position,
        rotation: opts.rotation,
        scale: opts.scale,
        light: {
          color: opts.color,
          intensity: opts.intensity,
          distance: opts.distance,
          width: opts.width,
          height: opts.height,
          angle: opts.angle,
          penumbra: opts.penumbra,
        },
      });
      return createHandle(tempId);
    },
    createProceduralTexture: (opts: ProceduralTexOptions = {}) => {
      if (textures.length >= MAX_TEXTURES) {
        throw new Error(`Script exceeded maximum procedural textures (${MAX_TEXTURES}).`);
      }
      const tempTexId = `tmp_tex_${texCounter++}`;
      const payload = synthesizeProceduralTexture(tempTexId, opts);
      textures.push(payload);
      return { tempTexId, name: payload.name, width: payload.width, height: payload.height };
    },
    clearGenerated: () => {
      pushCommand({ type: 'clearGenerated' });
    },
    deleteNode: (targetId: string) => {
      pushCommand({ type: 'deleteNode', targetId });
    },
    log: (...args: unknown[]) => {
      const msg = args
        .map((a) => {
          if (typeof a === 'string') return a;
          try {
            return JSON.stringify(a);
          } catch {
            return String(a);
          }
        })
        .join(' ');
      logs.push({ level: 'info', message: msg, timestamp: Date.now() });
    },
    warn: (...args: unknown[]) => {
      logs.push({
        level: 'warn',
        message: args.map((a) => String(a)).join(' '),
        timestamp: Date.now(),
      });
    },
  };

  // Shadow all network, DOM, storage, and worker APIs inside sandbox scope
  const sandboxFn = new Function(
    'DimensiX',
    'console',
    'window',
    'document',
    'self',
    'globalThis',
    'fetch',
    'XMLHttpRequest',
    'WebSocket',
    'EventSource',
    'navigator',
    'indexedDB',
    'localStorage',
    'sessionStorage',
    'caches',
    'importScripts',
    'Worker',
    'SharedWorker',
    'BroadcastChannel',
    `"use strict";\n${code}`,
  );

  const sandboxConsole = {
    log: (...a: unknown[]) => DimensiX.log(...a),
    warn: (...a: unknown[]) => DimensiX.warn(...a),
    error: (...a: unknown[]) =>
      logs.push({
        level: 'error',
        message: a.map((x) => String(x)).join(' '),
        timestamp: Date.now(),
      }),
  };

  sandboxFn(
    DimensiX,
    sandboxConsole,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
  );

  return { commands, textures, logs };
}

self.onmessage = (event: MessageEvent<WorkerRunRequest>) => {
  const { requestId, code } = event.data;
  const start = performance.now();
  try {
    const { commands, textures, logs } = executeInIsolatedScope(code);
    const transferables: ArrayBuffer[] = textures.map((t) => t.rgba.buffer as ArrayBuffer);
    (self as unknown as Worker).postMessage(
      {
        requestId,
        ok: true,
        commands,
        textures,
        logs,
        durationMs: Math.round((performance.now() - start) * 100) / 100,
      },
      transferables,
    );
  } catch (err) {
    (self as unknown as Worker).postMessage({
      requestId,
      ok: false,
      commands: [],
      textures: [],
      logs: [
        {
          level: 'error',
          message: err instanceof Error ? err.message : String(err),
          timestamp: Date.now(),
        },
      ],
      error: err instanceof Error ? err.message : String(err),
      durationMs: Math.round((performance.now() - start) * 100) / 100,
    });
  }
};
