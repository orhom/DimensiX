import {
  cloneMaterial,
  cloneNode,
  cloneSnapshot,
  createDefaultMaterial,
  createDefaultNode,
  type CameraNodeData,
  type LightData,
  type MaterialData,
  type NodeType,
  type SceneNode,
  type SceneSnapshot,
  type TransformData,
  type Vec3,
} from './SceneNode';
import type { ScriptCommand } from '../scripting/ScriptTypes';
import { sanitizeRepeatValue } from '../rendering/TextureTilingMath';

const MAX_HISTORY = 100;

export class SceneGraphManager {
  private nodes: SceneNode[] = [];
  private selectedId: string | null = null;
  private selectedSubmeshIndex: number | null = null;
  private undoStack: SceneSnapshot[] = [];
  private redoStack: SceneSnapshot[] = [];
  private idCounter = 1;

  constructor(initialSnapshot?: SceneSnapshot) {
    if (initialSnapshot) {
      this.loadSnapshot(initialSnapshot);
    }
  }

  loadSnapshot(snapshot: SceneSnapshot): void {
    const cloned = cloneSnapshot(snapshot);
    this.nodes = cloned.nodes;
    this.selectedId =
      cloned.selectedId && this.nodes.some((n) => n.id === cloned.selectedId)
        ? cloned.selectedId
        : null;
    this.selectedSubmeshIndex =
      this.selectedId && typeof cloned.selectedSubmeshIndex === 'number'
        ? cloned.selectedSubmeshIndex
        : null;
    this.undoStack = [];
    this.redoStack = [];
    this.syncIdCounter();
  }

  getSnapshot(): SceneSnapshot {
    return cloneSnapshot({
      nodes: this.nodes,
      selectedId: this.selectedId,
      selectedSubmeshIndex: this.selectedSubmeshIndex,
    });
  }

  getNodes(): SceneNode[] {
    return this.nodes.map(cloneNode);
  }

  getNode(id: string): SceneNode | null {
    const found = this.nodes.find((n) => n.id === id);
    return found ? cloneNode(found) : null;
  }

  getSelectedId(): string | null {
    return this.selectedId;
  }

  getSelectedSubmeshIndex(): number | null {
    return this.selectedSubmeshIndex;
  }

  getSelectedNode(): SceneNode | null {
    return this.selectedId ? this.getNode(this.selectedId) : null;
  }

  getChildren(parentId: string | null): SceneNode[] {
    return this.nodes.filter((n) => n.parentId === parentId).map(cloneNode);
  }

  canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  selectNode(id: string | null, submeshIndex: number | null = null): SceneNode | null {
    if (id !== null && !this.nodes.some((n) => n.id === id)) {
      return this.getSelectedNode();
    }
    this.selectedId = id;
    this.selectedSubmeshIndex = id !== null && typeof submeshIndex === 'number' ? submeshIndex : null;
    return this.getSelectedNode();
  }

  addNode(
    type: NodeType,
    name?: string,
    options?: {
      parentId?: string | null;
      position?: Partial<Vec3>;
      rotation?: Partial<Vec3>;
      scale?: Partial<Vec3>;
      color?: string;
      select?: boolean;
      modelAsset?: SceneNode['modelAsset'];
    },
  ): SceneNode {
    this.pushUndo();
    const id = this.generateId(type);
    const resolvedName = name?.trim() || this.generateDefaultName(type);
    const parentId =
      options?.parentId && this.nodes.some((n) => n.id === options.parentId)
        ? options.parentId
        : null;

    const node = createDefaultNode(type, id, resolvedName, {
      parentId,
      position: options?.position,
      rotation: options?.rotation,
      scale: options?.scale,
      color: options?.color,
      modelAsset: options?.modelAsset,
    });
    this.nodes.push(node);
    if (options?.select !== false) {
      this.selectedId = node.id;
      this.selectedSubmeshIndex = null;
    }
    return cloneNode(node);
  }

  duplicateNode(id: string): SceneNode | null {
    const source = this.nodes.find((n) => n.id === id);
    if (!source) return null;

    this.pushUndo();
    const idMap = new Map<string, string>();
    const subtree = this.collectSubtreeIds(id);
    const created: SceneNode[] = [];

    for (const oldId of subtree) {
      const original = this.nodes.find((n) => n.id === oldId);
      if (!original) continue;
      const newId = this.generateId(original.type);
      idMap.set(oldId, newId);
    }

    for (const oldId of subtree) {
      const original = this.nodes.find((n) => n.id === oldId);
      if (!original) continue;
      const copy = cloneNode(original);
      copy.id = idMap.get(oldId)!;
      if (oldId === id) {
        copy.name = `${original.name} (Copy)`;
        copy.transform.position.x = Number((copy.transform.position.x + 0.8).toFixed(3));
        copy.transform.position.z = Number((copy.transform.position.z + 0.8).toFixed(3));
      } else if (copy.parentId && idMap.has(copy.parentId)) {
        copy.parentId = idMap.get(copy.parentId)!;
      }
      this.nodes.push(copy);
      created.push(copy);
    }

    const rootCopy = created[0] ?? null;
    if (rootCopy) {
      this.selectedId = rootCopy.id;
      this.selectedSubmeshIndex = null;
      return cloneNode(rootCopy);
    }
    return null;
  }

  removeNode(id: string): string[] {
    if (!this.nodes.some((n) => n.id === id)) return [];

    this.pushUndo();
    const toRemove = new Set(this.collectSubtreeIds(id));
    this.nodes = this.nodes.filter((n) => !toRemove.has(n.id));
    if (this.selectedId && toRemove.has(this.selectedId)) {
      this.selectedId = this.nodes[0]?.id ?? null;
      this.selectedSubmeshIndex = null;
    }
    return [...toRemove];
  }

  renameNode(id: string, nextName: string): SceneNode | null {
    const trimmed = nextName.trim();
    if (!trimmed) return null;
    const target = this.nodes.find((n) => n.id === id);
    if (!target || target.name === trimmed) return null;

    this.pushUndo();
    target.name = trimmed;
    return cloneNode(target);
  }

  setVisibility(id: string, visible: boolean): SceneNode | null {
    const target = this.nodes.find((n) => n.id === id);
    if (!target || target.visible === visible) return null;

    this.pushUndo();
    target.visible = visible;
    return cloneNode(target);
  }

  setLocked(id: string, locked: boolean): SceneNode | null {
    const target = this.nodes.find((n) => n.id === id);
    if (!target || target.locked === locked) return null;

    this.pushUndo();
    target.locked = locked;
    return cloneNode(target);
  }

  reparentNode(id: string, newParentId: string | null): boolean {
    const target = this.nodes.find((n) => n.id === id);
    if (!target) return false;
    if (target.parentId === newParentId) return false;
    if (newParentId !== null) {
      const parent = this.nodes.find((n) => n.id === newParentId);
      if (!parent) return false;
      const subtree = new Set(this.collectSubtreeIds(id));
      if (subtree.has(newParentId)) return false; // Prevent cycles
    }

    this.pushUndo();
    target.parentId = newParentId;
    return true;
  }

  updateTransform(
    id: string,
    patch: Partial<{ position: Partial<Vec3>; rotation: Partial<Vec3>; scale: Partial<Vec3> }>,
    recordHistory = true,
  ): SceneNode | null {
    const target = this.nodes.find((n) => n.id === id);
    if (!target || target.locked) return null;

    if (recordHistory) {
      this.pushUndo();
    }

    const next: TransformData = {
      position: { ...target.transform.position, ...patch.position },
      rotation: { ...target.transform.rotation, ...patch.rotation },
      scale: { ...target.transform.scale, ...patch.scale },
    };

    // Guard against zero scale collapsing matrices
    next.scale.x = Math.abs(next.scale.x) < 0.01 ? 0.01 : next.scale.x;
    next.scale.y = Math.abs(next.scale.y) < 0.01 ? 0.01 : next.scale.y;
    next.scale.z = Math.abs(next.scale.z) < 0.01 ? 0.01 : next.scale.z;

    target.transform = next;
    return cloneNode(target);
  }

  resetTransform(id: string): SceneNode | null {
    const target = this.nodes.find((n) => n.id === id);
    if (!target || target.locked) return null;

    this.pushUndo();
    target.transform = {
      position: { x: 0, y: target.type === 'plane' || target.type === 'model' ? 0 : 0.6, z: 0 },
      rotation: { x: target.type === 'plane' ? -90 : 0, y: 0, z: 0 },
      scale: { x: target.type === 'plane' ? 4 : 1, y: target.type === 'plane' ? 4 : 1, z: 1 },
    };
    return cloneNode(target);
  }

  updateMaterial(id: string, patch: Partial<MaterialData>, recordHistory = true): SceneNode | null {
    const target = this.nodes.find((n) => n.id === id);
    if (!target) return null;
    if (!target.material) {
      if (target.type !== 'model') return null;
    }

    if (recordHistory) {
      this.pushUndo();
    }

    const prev = target.material ?? {
      color: '#FFFFFF',
      roughness: 0.45,
      metalness: 0.2,
      wireframe: false,
      useSubmeshMaterials: true,
    };

    target.material = mergeMaterialData(prev, patch);
    return cloneNode(target);
  }

  updateSubmeshMaterial(
    id: string,
    submeshIndex: number,
    patch: Partial<MaterialData>,
    recordHistory = true,
    baselineMaterial?: Partial<MaterialData>,
  ): SceneNode | null {
    const target = this.nodes.find((n) => n.id === id);
    if (!target || submeshIndex < 0) return null;

    if (recordHistory) {
      this.pushUndo();
    }

    if (!target.submeshMaterials) {
      target.submeshMaterials = {};
    }

    const prev =
      target.submeshMaterials[submeshIndex] ??
      createDefaultMaterial({
        color: baselineMaterial?.color ?? '#FFFFFF',
        roughness: baselineMaterial?.roughness ?? 0.42,
        metalness: baselineMaterial?.metalness ?? 0.25,
        transmission: baselineMaterial?.transmission ?? 0,
        ior: baselineMaterial?.ior ?? 1.5,
        emissive: baselineMaterial?.emissive ?? '#000000',
        emissiveIntensity: baselineMaterial?.emissiveIntensity ?? 0,
        opacity: baselineMaterial?.opacity ?? 1,
        specularIntensity: baselineMaterial?.specularIntensity ?? 0.5,
        specularColor: baselineMaterial?.specularColor ?? '#FFFFFF',
        normalStrength: baselineMaterial?.normalStrength ?? 1,
        aoIntensity: baselineMaterial?.aoIntensity ?? 1,
        heightScale: baselineMaterial?.heightScale ?? 0.04,
        doubleSided: baselineMaterial?.doubleSided ?? false,
        uvScale: baselineMaterial?.uvScale,
        uvOffset: baselineMaterial?.uvOffset,
        textures: baselineMaterial?.textures,
      });

    target.submeshMaterials[submeshIndex] = mergeMaterialData(prev, patch, true);
    return cloneNode(target);
  }

  restoreSubmeshMaterial(id: string, submeshIndex: number): SceneNode | null {
    const target = this.nodes.find((n) => n.id === id);
    if (!target || !target.submeshMaterials || !(submeshIndex in target.submeshMaterials)) {
      return null;
    }
    this.pushUndo();
    delete target.submeshMaterials[submeshIndex];
    if (Object.keys(target.submeshMaterials).length === 0) {
      delete target.submeshMaterials;
    }
    return cloneNode(target);
  }

  /**
   * Executes a validated declarative script command batch inside a single atomic
   * Undo checkpoint so Undo reverts the entire generated output cleanly.
   */
  applyScriptBatch(
    commands: ScriptCommand[],
    tempTexIdToAssetId: Map<string, string>,
  ): { createdIds: string[]; clearedCount: number } {
    if (commands.length === 0) {
      return { createdIds: [], clearedCount: 0 };
    }

    this.pushUndo();
    const tempToRealId = new Map<string, string>();
    const createdIds: string[] = [];
    let clearedCount = 0;

    for (const cmd of commands) {
      if (cmd.type === 'clearGenerated') {
        const before = this.nodes.length;
        this.nodes = this.nodes.filter((n) => !n.isScriptGenerated);
        clearedCount += before - this.nodes.length;
        if (this.selectedId && !this.nodes.some((n) => n.id === this.selectedId)) {
          this.selectedId = this.nodes[0]?.id ?? null;
          this.selectedSubmeshIndex = null;
        }
        continue;
      }

      if (cmd.type === 'deleteNode') {
        const toRemove = new Set(this.collectSubtreeIds(cmd.targetId));
        this.nodes = this.nodes.filter((n) => !toRemove.has(n.id));
        if (this.selectedId && toRemove.has(this.selectedId)) {
          this.selectedId = this.nodes[0]?.id ?? null;
          this.selectedSubmeshIndex = null;
        }
        continue;
      }

      if (cmd.type === 'createNode') {
        const id = this.generateId(cmd.nodeType);
        const parentId = cmd.parentTempId
          ? tempToRealId.get(cmd.parentTempId) ??
            (this.nodes.some((n) => n.id === cmd.parentTempId) ? cmd.parentTempId : null)
          : null;
        const resolvedName = cmd.name?.trim() || this.generateDefaultName(cmd.nodeType);

        const node = createDefaultNode(cmd.nodeType, id, resolvedName, {
          parentId,
          position: cmd.position,
          rotation: cmd.rotation,
          scale: cmd.scale,
          color: cmd.material?.color ?? cmd.light?.color,
          roughness: cmd.material?.roughness,
          metalness: cmd.material?.metalness,
          transmission: cmd.material?.transmission,
          ior: cmd.material?.ior,
          emissive: cmd.material?.emissive,
          emissiveIntensity: cmd.material?.emissiveIntensity,
          intensity: cmd.light?.intensity,
          distance: cmd.light?.distance,
          width: cmd.light?.width,
          height: cmd.light?.height,
          angle: cmd.light?.angle,
          penumbra: cmd.light?.penumbra,
        });
        node.isScriptGenerated = true;
        if (node.material && cmd.material) {
          node.material = mergeMaterialData(node.material, cmd.material);
        }
        this.nodes.push(node);
        tempToRealId.set(cmd.tempId, id);
        createdIds.push(id);
        continue;
      }

      if (cmd.type === 'updateTransform') {
        const realId = tempToRealId.get(cmd.targetTempId) ?? cmd.targetTempId;
        this.updateTransform(
          realId,
          { position: cmd.position, rotation: cmd.rotation, scale: cmd.scale },
          false,
        );
        continue;
      }

      if (cmd.type === 'updateMaterial') {
        const realId = tempToRealId.get(cmd.targetTempId) ?? cmd.targetTempId;
        this.updateMaterial(realId, cmd.material, false);
        continue;
      }

      if (cmd.type === 'assignProceduralTexture') {
        const realId = tempToRealId.get(cmd.targetTempId) ?? cmd.targetTempId;
        const assetId = tempTexIdToAssetId.get(cmd.tempTexId);
        if (assetId) {
          this.updateMaterial(realId, { textures: { [cmd.slot]: assetId } }, false);
        }
      }
    }

    if (createdIds.length > 0) {
      this.selectedId = createdIds[0];
      this.selectedSubmeshIndex = null;
    }

    return { createdIds, clearedCount };
  }

  clearScriptGenerated(): number {
    const hasAny = this.nodes.some((n) => n.isScriptGenerated);
    if (!hasAny) return 0;
    this.pushUndo();
    const before = this.nodes.length;
    this.nodes = this.nodes.filter((n) => !n.isScriptGenerated);
    if (this.selectedId && !this.nodes.some((n) => n.id === this.selectedId)) {
      this.selectedId = this.nodes[0]?.id ?? null;
      this.selectedSubmeshIndex = null;
    }
    return before - this.nodes.length;
  }

  updateLight(id: string, patch: Partial<LightData>, recordHistory = true): SceneNode | null {
    const target = this.nodes.find((n) => n.id === id);
    if (!target || !target.light) return null;

    if (recordHistory) {
      this.pushUndo();
    }

    target.light = {
      ...target.light,
      ...patch,
      intensity: clamp(patch.intensity ?? target.light.intensity, 0, 40),
      distance: clamp(patch.distance ?? target.light.distance, 1, 100),
      angle:
        patch.angle !== undefined || target.light.angle !== undefined
          ? clamp(patch.angle ?? target.light.angle ?? 32, 5, 85)
          : undefined,
      penumbra:
        patch.penumbra !== undefined || target.light.penumbra !== undefined
          ? clamp(patch.penumbra ?? target.light.penumbra ?? 0.45, 0, 1)
          : undefined,
      width:
        patch.width !== undefined || target.light.width !== undefined
          ? clamp(patch.width ?? target.light.width ?? 2.4, 0.2, 20)
          : undefined,
      height:
        patch.height !== undefined || target.light.height !== undefined
          ? clamp(patch.height ?? target.light.height ?? 1.6, 0.2, 20)
          : undefined,
      softness:
        patch.softness !== undefined || target.light.softness !== undefined
          ? clamp(patch.softness ?? target.light.softness ?? 0.15, 0, 2)
          : undefined,
    };
    return cloneNode(target);
  }

  updateCamera(id: string, patch: Partial<CameraNodeData>, recordHistory = true): SceneNode | null {
    const target = this.nodes.find((n) => n.id === id);
    if (!target || !target.camera) return null;

    if (recordHistory) {
      this.pushUndo();
    }

    const near = clamp(patch.near ?? target.camera.near, 0.01, 10);
    const far = clamp(patch.far ?? target.camera.far, near + 5, 1000);
    target.camera = {
      ...target.camera,
      ...patch,
      fov: clamp(patch.fov ?? target.camera.fov, 20, 110),
      near,
      far,
    };
    return cloneNode(target);
  }

  recordHistoryCheckpoint(): void {
    this.pushUndo();
  }

  undo(): SceneSnapshot | null {
    const previous = this.undoStack.pop();
    if (!previous) return null;

    this.redoStack.push(this.getSnapshot());
    const restored = cloneSnapshot(previous);
    this.nodes = restored.nodes;
    this.selectedId =
      restored.selectedId && this.nodes.some((n) => n.id === restored.selectedId)
        ? restored.selectedId
        : null;
    this.selectedSubmeshIndex =
      this.selectedId && typeof restored.selectedSubmeshIndex === 'number'
        ? restored.selectedSubmeshIndex
        : null;
    return this.getSnapshot();
  }

  redo(): SceneSnapshot | null {
    const next = this.redoStack.pop();
    if (!next) return null;

    this.undoStack.push(this.getSnapshot());
    const restored = cloneSnapshot(next);
    this.nodes = restored.nodes;
    this.selectedId =
      restored.selectedId && this.nodes.some((n) => n.id === restored.selectedId)
        ? restored.selectedId
        : null;
    this.selectedSubmeshIndex =
      this.selectedId && typeof restored.selectedSubmeshIndex === 'number'
        ? restored.selectedSubmeshIndex
        : null;
    return this.getSnapshot();
  }

  private pushUndo(): void {
    this.undoStack.push(this.getSnapshot());
    if (this.undoStack.length > MAX_HISTORY) {
      this.undoStack.shift();
    }
    this.redoStack = [];
  }

  private collectSubtreeIds(rootId: string): string[] {
    const result: string[] = [rootId];
    const queue = [rootId];
    while (queue.length > 0) {
      const current = queue.shift()!;
      for (const node of this.nodes) {
        if (node.parentId === current) {
          result.push(node.id);
          queue.push(node.id);
        }
      }
    }
    return result;
  }

  private generateId(type: NodeType): string {
    let candidate = `${type}_${this.idCounter++}`;
    while (this.nodes.some((n) => n.id === candidate)) {
      candidate = `${type}_${this.idCounter++}`;
    }
    return candidate;
  }

  private generateDefaultName(type: NodeType): string {
    const prefixMap: Record<NodeType, string> = {
      box: 'Cube',
      sphere: 'Sphere',
      cylinder: 'Cylinder',
      cone: 'Cone',
      torus: 'Torus',
      plane: 'Plane',
      group: 'Group',
      pointLight: 'Point Light',
      directionalLight: 'Sun Light',
      spotLight: 'Spot Light',
      areaLight: 'Area Light',
      camera: 'Camera',
      model: 'Model',
    };
    const prefix = prefixMap[type];
    const existing = this.nodes.filter((n) => n.type === type).length;
    return `${prefix} ${existing + 1}`;
  }

  private syncIdCounter(): void {
    this.idCounter = this.nodes.length + 1;
  }
}

function mergeMaterialData(
  prev: MaterialData,
  patch: Partial<MaterialData>,
  preserveSubmeshMode = false,
): MaterialData {
  const nextTextures = patch.textures
    ? { ...(prev.textures ?? {}), ...patch.textures }
    : prev.textures
      ? { ...prev.textures }
      : undefined;
  if (nextTextures) {
    for (const k of Object.keys(nextTextures) as Array<keyof typeof nextTextures>) {
      if (!nextTextures[k]) delete nextTextures[k];
    }
  }

  const nextUvScale = patch.uvScale
    ? {
        x: sanitizeRepeatValue(patch.uvScale.x, prev.uvScale?.x ?? 1),
        y: sanitizeRepeatValue(patch.uvScale.y, prev.uvScale?.y ?? 1),
      }
    : prev.uvScale
      ? {
          x: sanitizeRepeatValue(prev.uvScale.x, 1),
          y: sanitizeRepeatValue(prev.uvScale.y, 1),
        }
      : { x: 1, y: 1 };

  const nextUvOffset = patch.uvOffset
    ? {
        x: clamp(patch.uvOffset.x, -100, 100),
        y: clamp(patch.uvOffset.y, -100, 100),
      }
    : prev.uvOffset
      ? { ...prev.uvOffset }
      : { x: 0, y: 0 };

  const OVERRIDABLE_KEYS: Array<keyof MaterialData> = [
    'color',
    'roughness',
    'metalness',
    'transmission',
    'ior',
    'emissive',
    'emissiveIntensity',
    'opacity',
    'alphaTest',
    'normalStrength',
    'aoIntensity',
    'heightScale',
    'specularIntensity',
    'specularColor',
    'doubleSided',
    'wireframe',
  ];

  const scalarEdited =
    patch.color !== undefined ||
    patch.roughness !== undefined ||
    patch.metalness !== undefined ||
    patch.transmission !== undefined ||
    patch.ior !== undefined ||
    patch.emissive !== undefined ||
    patch.emissiveIntensity !== undefined ||
    patch.opacity !== undefined ||
    patch.specularIntensity !== undefined ||
    patch.specularColor !== undefined ||
    patch.wireframe !== undefined;

  const nextUseSubmesh = preserveSubmeshMode
    ? prev.useSubmeshMaterials
    : patch.useSubmeshMaterials !== undefined
      ? patch.useSubmeshMaterials
      : scalarEdited
        ? false
        : prev.useSubmeshMaterials;

  let nextOverridden: Partial<Record<keyof MaterialData, boolean>> | undefined;
  if (patch.useSubmeshMaterials === true) {
    nextOverridden = undefined;
  } else {
    const mergedFlags: Partial<Record<keyof MaterialData, boolean>> = {
      ...(prev.overriddenFields ?? {}),
      ...(patch.overriddenFields ?? {}),
    };
    for (const k of OVERRIDABLE_KEYS) {
      if (patch[k] !== undefined) {
        mergedFlags[k] = true;
      }
    }
    nextOverridden = Object.keys(mergedFlags).length > 0 ? mergedFlags : undefined;
  }

  return {
    ...prev,
    ...patch,
    roughness: clamp(patch.roughness ?? prev.roughness, 0, 1),
    metalness: clamp(patch.metalness ?? prev.metalness, 0, 1),
    transmission: clamp(patch.transmission ?? prev.transmission ?? 0, 0, 1),
    ior: clamp(patch.ior ?? prev.ior ?? 1.5, 1.0, 2.5),
    emissiveIntensity: clamp(patch.emissiveIntensity ?? prev.emissiveIntensity ?? 0, 0, 12),
    opacity: clamp(patch.opacity ?? prev.opacity ?? 1, 0, 1),
    alphaTest: clamp(patch.alphaTest ?? prev.alphaTest ?? 0, 0, 0.9),
    normalStrength: clamp(patch.normalStrength ?? prev.normalStrength ?? 1, 0, 3),
    aoIntensity: clamp(patch.aoIntensity ?? prev.aoIntensity ?? 1, 0, 2),
    heightScale: clamp(patch.heightScale ?? prev.heightScale ?? 0.04, 0, 0.3),
    specularIntensity: clamp(patch.specularIntensity ?? prev.specularIntensity ?? 0.5, 0, 1),
    uvScale: nextUvScale,
    uvOffset: nextUvOffset,
    uvLockAspect: patch.uvLockAspect ?? prev.uvLockAspect ?? true,
    textures: nextTextures,
    useSubmeshMaterials: nextUseSubmesh,
    overriddenFields: nextOverridden,
  };
}

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}
