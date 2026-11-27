import * as THREE from 'three';
import type { ModelAssetRegistry } from '../assets/ModelAssetRegistry';
import type { ImportedMaterialDescriptor } from '../assets/ModelAssetTypes';
import type { PbrTextureRegistry } from '../assets/PbrTextureRegistry';
import {
  buildTwoLevelBVH,
  packBVHForGPU,
  repackTLASAndInstancesForGPU,
  updateTwoLevelBVHTransforms,
  type BLAS,
  type BVHGeometrySource,
  type BVHInstanceDescriptor,
  type PackedGPUBVH,
  type TwoLevelBVH,
} from '../bvh/BVHBuilder';
import {
  countGeometryTriangles,
  ensureGeometryUv2,
  type GeometryLodLevel,
} from '../geometry/MeshLodSystem';
import {
  isLightNodeType,
  type MaterialData,
  type NodeType,
  type PbrTextureSlotKey,
  type SceneNode,
  type SceneSnapshot,
} from '../scene/SceneNode';

import { resampleRgbaBilinear } from './PbrColorMath';
import { buildEmissiveTriangleLightPack } from './UnifiedLightingSystem';

export const MAT_TEXELS = 8; // 8 RGBA32F texels (32 floats) per material
export const TEX_LAYER_SIZE = 512;
export const TEX_MAX_LAYERS = 64;

export interface PackedMaterialEntry {
  color: [number, number, number];
  roughness: number;
  metalness: number;
  transmission: number;
  ior: number;
  opacity: number;
  emissive: [number, number, number];
  doubleSided: boolean;
  slots: {
    baseColor: number;
    normal: number;
    roughness: number;
    metalness: number;
    ao: number;
    height: number;
    opacity: number;
    emissive: number;
    specular: number;
  };
  normalStrength: number;
  aoIntensity: number;
  heightScale: number;
  specularColor: [number, number, number];
  specularIntensity: number;
  uvScale: [number, number];
  uvOffset: [number, number];
}

export interface SceneLightDescriptor {
  id: string;
  type: 'pointLight' | 'directionalLight' | 'spotLight' | 'areaLight';
  position: [number, number, number];
  direction: [number, number, number];
  tangentU: [number, number, number];
  tangentV: [number, number, number];
  color: [number, number, number];
  intensity: number;
  distance: number;
  angleRad: number;
  penumbra: number;
  width: number;
  height: number;
  softness: number;
  castShadow: boolean;
}

export interface PackedSceneForPathTracer {
  bvh: TwoLevelBVH;
  gpuBvh: PackedGPUBVH;
  lodLevel: GeometryLodLevel;
  originalTriangleCount: number;
  hasSimplifiableGeometry: boolean;
  materialsData: Float32Array;
  materialsWidth: number;
  materialsHeight: number;
  materialCount: number;
  lightsData: Float32Array;
  lightCount: number;
  lights: SceneLightDescriptor[];
  emissiveTriData: Float32Array;
  emissiveTriWidth: number;
  emissiveTriHeight: number;
  emissiveTriCount: number;
  emissiveTotalPower: number;
  texArrayData: Uint8Array;
  texLayerSize: number;
  texLayerCount: number;
  textureCount: number;
  totalMemoryBytes: number;
}

export function createPrimitiveGeometry(
  type: Exclude<
    NodeType,
    'group' | 'camera' | 'model' | 'pointLight' | 'directionalLight' | 'spotLight' | 'areaLight'
  >,
): THREE.BufferGeometry {
  let geo: THREE.BufferGeometry;
  switch (type) {
    case 'box':
      geo = new THREE.BoxGeometry(1, 1, 1, 8, 8, 8);
      break;
    case 'sphere':
      geo = new THREE.SphereGeometry(0.55, 28, 20);
      break;
    case 'cylinder':
      geo = new THREE.CylinderGeometry(0.5, 0.5, 1, 28, 4);
      break;
    case 'cone':
      geo = new THREE.ConeGeometry(0.55, 1.1, 28, 4);
      break;
    case 'torus':
      geo = new THREE.TorusGeometry(0.5, 0.18, 16, 36);
      break;
    case 'plane':
      geo = new THREE.PlaneGeometry(1, 1, 16, 16);
      break;
  }
  ensureGeometryUv2(geo);
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

export function computeNodeWorldMatrices(nodes: SceneNode[]): Map<string, THREE.Matrix4> {
  const byId = new Map<string, SceneNode>();
  for (const n of nodes) byId.set(n.id, n);

  const localMats = new Map<string, THREE.Matrix4>();
  const euler = new THREE.Euler();
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scale = new THREE.Vector3();

  for (const n of nodes) {
    pos.set(n.transform.position.x, n.transform.position.y, n.transform.position.z);
    euler.set(
      THREE.MathUtils.degToRad(n.transform.rotation.x),
      THREE.MathUtils.degToRad(n.transform.rotation.y),
      THREE.MathUtils.degToRad(n.transform.rotation.z),
      'XYZ',
    );
    quat.setFromEuler(euler);
    scale.set(
      Math.abs(n.transform.scale.x) < 1e-4 ? 1e-4 : n.transform.scale.x,
      Math.abs(n.transform.scale.y) < 1e-4 ? 1e-4 : n.transform.scale.y,
      Math.abs(n.transform.scale.z) < 1e-4 ? 1e-4 : n.transform.scale.z,
    );
    const m = new THREE.Matrix4().compose(pos, quat, scale);
    localMats.set(n.id, m);
  }

  const worldMats = new Map<string, THREE.Matrix4>();
  const resolving = new Set<string>();

  const resolve = (id: string): THREE.Matrix4 => {
    const existing = worldMats.get(id);
    if (existing) return existing;

    const node = byId.get(id);
    if (!node) return new THREE.Matrix4();

    const local = localMats.get(id) ?? new THREE.Matrix4();
    if (!node.parentId || !byId.has(node.parentId) || resolving.has(id)) {
      const m = local.clone();
      worldMats.set(id, m);
      return m;
    }

    resolving.add(id);
    const parentWorld = resolve(node.parentId);
    resolving.delete(id);

    const m = new THREE.Matrix4().multiplyMatrices(parentWorld, local);
    worldMats.set(id, m);
    return m;
  };

  for (const n of nodes) {
    resolve(n.id);
  }
  return worldMats;
}

export function isNodeEffectivelyVisible(
  node: SceneNode,
  byId: Map<string, SceneNode>,
): boolean {
  let curr: SceneNode | undefined = node;
  let guard = 0;
  while (curr && guard++ < 64) {
    if (!curr.visible) return false;
    curr = curr.parentId ? byId.get(curr.parentId) : undefined;
  }
  return true;
}

export class PrimitiveGeometryCache {
  private map = new Map<string, THREE.BufferGeometry>();

  get(key: 'box' | 'sphere' | 'cylinder' | 'cone' | 'torus' | 'plane'): THREE.BufferGeometry {
    let geo = this.map.get(key);
    if (!geo) {
      geo = createPrimitiveGeometry(key);
      this.map.set(key, geo);
    }
    return geo;
  }

  count(): number {
    return this.map.size;
  }

  dispose(): void {
    for (const geo of this.map.values()) {
      geo.dispose();
    }
    this.map.clear();
  }
}

export function collectPathTracerMaterialsAndAtlas(
  snapshot: SceneSnapshot,
  assetRegistry: ModelAssetRegistry | null,
  textureRegistry?: PbrTextureRegistry | null,
): {
  materialsData: Float32Array;
  materialsWidth: number;
  materialsHeight: number;
  materialCount: number;
  texArrayData: Uint8Array;
  texLayerSize: number;
  texLayerCount: number;
  textureCount: number;
} {
  const byId = new Map<string, SceneNode>();
  for (const n of snapshot.nodes) byId.set(n.id, n);

  const materials: PackedMaterialEntry[] = [];
  const queuedLayers: Array<{ width: number; height: number; rgba: Uint8Array }> = [];
  const textureSlotByKey = new Map<string, number>();

  const queueLayer = (key: string, width: number, height: number, rgba: Uint8Array): number => {
    const existing = textureSlotByKey.get(key);
    if (existing !== undefined) return existing;
    if (queuedLayers.length >= TEX_MAX_LAYERS || width <= 0 || height <= 0) return -1;

    const slot = queuedLayers.length;
    textureSlotByKey.set(key, slot);
    queuedLayers.push({ width, height, rgba });
    return slot;
  };

  const resolveUserTextureSlot = (texId?: string): number => {
    if (!texId || !textureRegistry) return -1;
    const asset = textureRegistry.get(texId);
    if (!asset) return -1;
    return queueLayer(`pbr:${asset.id}`, asset.width, asset.height, asset.rgba);
  };

  const colorTmp = new THREE.Color();
  const emissiveTmp = new THREE.Color();
  const specColorTmp = new THREE.Color();

  const buildNodeMaterialSlots = (matData?: MaterialData) => {
    const maps = matData?.textures;
    return {
      baseColor: resolveUserTextureSlot(maps?.baseColor),
      normal: resolveUserTextureSlot(maps?.normal),
      roughness: resolveUserTextureSlot(maps?.roughness),
      metalness: resolveUserTextureSlot(maps?.metalness),
      ao: resolveUserTextureSlot(maps?.ao),
      height: resolveUserTextureSlot(maps?.height),
      opacity: resolveUserTextureSlot(maps?.opacity),
      emissive: resolveUserTextureSlot(maps?.emissive),
      specular: resolveUserTextureSlot(maps?.specular),
    };
  };

  const nodeMatToPacked = (matData: MaterialData | undefined, fallbackDoubleSided: boolean): PackedMaterialEntry => {
    const slots = buildNodeMaterialSlots(matData);
    colorTmp.set(matData?.color ?? '#8B5CF6');
    const emHex = matData?.emissive ?? '#000000';
    emissiveTmp.set(emHex);
    specColorTmp.set(matData?.specularColor ?? '#FFFFFF');
    const emIntensity = matData?.emissiveIntensity ?? 0;
    const opacityVal = matData?.opacity ?? 1;
    const hasAlpha = slots.opacity >= 0 || opacityVal < 0.99;

    return {
      color: [colorTmp.r, colorTmp.g, colorTmp.b],
      roughness: Math.min(1, Math.max(0, matData?.roughness ?? 0.38)),
      metalness: matData?.metalness ?? 0.22,
      transmission: matData?.transmission ?? 0,
      ior: matData?.ior ?? 1.5,
      opacity: opacityVal,
      emissive: [
        emissiveTmp.r * emIntensity,
        emissiveTmp.g * emIntensity,
        emissiveTmp.b * emIntensity,
      ],
      doubleSided: Boolean(matData?.doubleSided || fallbackDoubleSided || hasAlpha),
      slots,
      normalStrength: matData?.normalStrength ?? 1.0,
      aoIntensity: matData?.aoIntensity ?? 1.0,
      heightScale: matData?.heightScale ?? 0.04,
      specularColor: [specColorTmp.r, specColorTmp.g, specColorTmp.b],
      specularIntensity: matData?.specularIntensity ?? 0.5,
      uvScale: [matData?.uvScale?.x ?? 1, matData?.uvScale?.y ?? 1],
      uvOffset: [matData?.uvOffset?.x ?? 0, matData?.uvOffset?.y ?? 0],
    };
  };

  for (const node of snapshot.nodes) {
    if (!isNodeEffectivelyVisible(node, byId)) continue;
    if (isLightNodeType(node.type) || node.type === 'group' || node.type === 'camera') continue;

    if (node.type === 'model' && node.modelAsset && assetRegistry) {
      const asset = assetRegistry.get(node.modelAsset.assetId);
      if (!asset) continue;

      for (const tex of asset.textures) {
        queueLayer(`${asset.assetId}:${tex.id}`, tex.width, tex.height, tex.rgba);
      }

      const nodeOverride = node.material;
      const overrideAll = Boolean(
        nodeOverride &&
          nodeOverride.useSubmeshMaterials === false &&
          !nodeOverride.overriddenFields,
      );
      const userSlots = buildNodeMaterialSlots(nodeOverride);

      for (let partIdx = 0; partIdx < asset.parts.length; partIdx++) {
        const part = asset.parts[partIdx];
        const subOverride = node.submeshMaterials?.[partIdx];
        const activeOverride = subOverride ?? nodeOverride;
        const forceOverride = Boolean(subOverride) || overrideAll;
        const activeSlots = subOverride ? buildNodeMaterialSlots(subOverride) : userSlots;
        const activeHasUserMap = Object.values(activeSlots).some((s) => s >= 0);

        if (part.materials.length === 0) {
          materials.push(nodeMatToPacked(activeOverride, false));
          continue;
        }
        for (const desc of part.materials) {
          if (forceOverride && activeOverride) {
            const packedOverride = nodeMatToPacked(activeOverride, desc.doubleSided);
            const pickSlot = (slotKey: PbrTextureSlotKey, importedTexId?: string | null) => {
              if (activeSlots[slotKey] >= 0) return activeSlots[slotKey];
              if (importedTexId) {
                return textureSlotByKey.get(`${asset.assetId}:${importedTexId}`) ?? -1;
              }
              return -1;
            };
            packedOverride.slots = {
              baseColor: pickSlot('baseColor', desc.textures?.baseColor ?? desc.textureId),
              normal: pickSlot('normal', desc.textures?.normal),
              roughness: pickSlot('roughness', desc.textures?.roughness),
              metalness: pickSlot('metalness', desc.textures?.metalness),
              ao: pickSlot('ao', desc.textures?.ao),
              height: pickSlot('height', desc.textures?.height),
              opacity: pickSlot('opacity', desc.textures?.opacity),
              emissive: pickSlot('emissive', desc.textures?.emissive),
              specular: pickSlot('specular', desc.textures?.specular),
            };
            materials.push(packedOverride);
          } else {
            const packed = descriptorToPackedMaterial(desc, asset.assetId, textureSlotByKey);
            const ov = activeOverride?.overriddenFields;
            if (activeOverride && ov) {
              if (ov.color) {
                colorTmp.set(activeOverride.color);
                packed.color = [colorTmp.r, colorTmp.g, colorTmp.b];
              }
              if (ov.roughness) packed.roughness = Math.min(1, Math.max(0, activeOverride.roughness));
              if (ov.metalness) packed.metalness = activeOverride.metalness;
              if (ov.transmission && activeOverride.transmission !== undefined) {
                packed.transmission = activeOverride.transmission;
              }
              if (ov.ior && activeOverride.ior !== undefined) packed.ior = activeOverride.ior;
              if (ov.opacity && activeOverride.opacity !== undefined) {
                packed.opacity = activeOverride.opacity;
              }
              if (ov.emissive || ov.emissiveIntensity) {
                emissiveTmp.set(activeOverride.emissive ?? '#000000');
                const emI = activeOverride.emissiveIntensity ?? 0;
                packed.emissive = [emissiveTmp.r * emI, emissiveTmp.g * emI, emissiveTmp.b * emI];
              }
              if (ov.specularColor && activeOverride.specularColor) {
                specColorTmp.set(activeOverride.specularColor);
                packed.specularColor = [specColorTmp.r, specColorTmp.g, specColorTmp.b];
              }
              if (ov.specularIntensity && activeOverride.specularIntensity !== undefined) {
                packed.specularIntensity = activeOverride.specularIntensity;
              }
              if (ov.normalStrength && activeOverride.normalStrength !== undefined) {
                packed.normalStrength = activeOverride.normalStrength;
              }
              if (ov.aoIntensity && activeOverride.aoIntensity !== undefined) {
                packed.aoIntensity = activeOverride.aoIntensity;
              }
              if (ov.heightScale && activeOverride.heightScale !== undefined) {
                packed.heightScale = activeOverride.heightScale;
              }
              if (ov.doubleSided && activeOverride.doubleSided !== undefined) {
                packed.doubleSided = activeOverride.doubleSided;
              }
            }
            if (activeHasUserMap && activeOverride) {
              if (activeSlots.baseColor >= 0) {
                packed.slots.baseColor = activeSlots.baseColor;
                if (!ov?.color) packed.color = [1, 1, 1];
              }
              if (activeSlots.normal >= 0) {
                packed.slots.normal = activeSlots.normal;
                packed.normalStrength = activeOverride.normalStrength ?? packed.normalStrength;
              }
              if (activeSlots.roughness >= 0) {
                packed.slots.roughness = activeSlots.roughness;
                if (!ov?.roughness) packed.roughness = 1.0;
              }
              if (activeSlots.metalness >= 0) {
                packed.slots.metalness = activeSlots.metalness;
                if (!ov?.metalness) packed.metalness = 1.0;
              }
              if (activeSlots.ao >= 0) {
                packed.slots.ao = activeSlots.ao;
                packed.aoIntensity = activeOverride.aoIntensity ?? packed.aoIntensity;
              }
              if (activeSlots.height >= 0) {
                packed.slots.height = activeSlots.height;
                packed.heightScale = activeOverride.heightScale ?? packed.heightScale;
              }
              if (activeSlots.opacity >= 0) {
                packed.slots.opacity = activeSlots.opacity;
                packed.opacity = activeOverride.opacity ?? packed.opacity;
                packed.doubleSided = true;
              }
              if (activeSlots.emissive >= 0) {
                packed.slots.emissive = activeSlots.emissive;
                emissiveTmp.set(activeOverride.emissive ?? '#000000');
                const emI = activeOverride.emissiveIntensity ?? 0;
                packed.emissive = [emissiveTmp.r * emI, emissiveTmp.g * emI, emissiveTmp.b * emI];
              }
              if (activeSlots.specular >= 0) {
                packed.slots.specular = activeSlots.specular;
                packed.specularIntensity =
                  activeOverride.specularIntensity ?? packed.specularIntensity;
              }
            }
            if (activeOverride?.uvScale) {
              packed.uvScale = [activeOverride.uvScale.x, activeOverride.uvScale.y];
            }
            if (activeOverride?.uvOffset) {
              packed.uvOffset = [activeOverride.uvOffset.x, activeOverride.uvOffset.y];
            }
            materials.push(packed);
          }
        }
      }
      continue;
    }

    if (
      node.type === 'box' ||
      node.type === 'sphere' ||
      node.type === 'cylinder' ||
      node.type === 'cone' ||
      node.type === 'torus' ||
      node.type === 'plane'
    ) {
      materials.push(nodeMatToPacked(node.material, node.type === 'plane'));
    }
  }

  const texLayerCount = Math.max(1, queuedLayers.length);
  const layerByteLen = TEX_LAYER_SIZE * TEX_LAYER_SIZE * 4;
  const texArrayData = new Uint8Array(layerByteLen * texLayerCount);
  for (let slot = 0; slot < queuedLayers.length; slot++) {
    const src = queuedLayers[slot];
    // Copy rows bottom-up into WebGL DataArrayTexture(flipY=false) so v=0 maps to image bottom
    const resampled = resampleRgbaBilinear(
      src.rgba,
      src.width,
      src.height,
      TEX_LAYER_SIZE,
      TEX_LAYER_SIZE,
      true,
    );
    texArrayData.set(resampled, slot * layerByteLen);
  }

  const matCount = Math.max(1, materials.length);
  const materialsWidth = 256;
  const materialsHeight = Math.max(1, Math.ceil((matCount * MAT_TEXELS) / materialsWidth));
  const materialsData = new Float32Array(materialsWidth * materialsHeight * 4);

  for (let i = 0; i < materials.length; i++) {
    const m = materials[i];
    const base = i * MAT_TEXELS * 4;
    // M0: color.rgb, roughness
    materialsData[base + 0] = m.color[0];
    materialsData[base + 1] = m.color[1];
    materialsData[base + 2] = m.color[2];
    materialsData[base + 3] = m.roughness;

    // M1: metalness, transmission, ior, opacity
    materialsData[base + 4] = m.metalness;
    materialsData[base + 5] = m.transmission;
    materialsData[base + 6] = m.ior;
    materialsData[base + 7] = m.opacity;

    // M2: emissive.rgb, doubleSided
    materialsData[base + 8] = m.emissive[0];
    materialsData[base + 9] = m.emissive[1];
    materialsData[base + 10] = m.emissive[2];
    materialsData[base + 11] = m.doubleSided ? 1 : 0;

    // M3: baseColorSlot, normalSlot, roughnessSlot, metalnessSlot
    materialsData[base + 12] = m.slots.baseColor;
    materialsData[base + 13] = m.slots.normal;
    materialsData[base + 14] = m.slots.roughness;
    materialsData[base + 15] = m.slots.metalness;

    // M4: aoSlot, heightSlot, opacitySlot, emissiveSlot
    materialsData[base + 16] = m.slots.ao;
    materialsData[base + 17] = m.slots.height;
    materialsData[base + 18] = m.slots.opacity;
    materialsData[base + 19] = m.slots.emissive;

    // M5: specularSlot, normalStrength, aoIntensity, heightScale
    materialsData[base + 20] = m.slots.specular;
    materialsData[base + 21] = m.normalStrength;
    materialsData[base + 22] = m.aoIntensity;
    materialsData[base + 23] = m.heightScale;

    // M6: specularColor.rgb, specularIntensity
    materialsData[base + 24] = m.specularColor[0];
    materialsData[base + 25] = m.specularColor[1];
    materialsData[base + 26] = m.specularColor[2];
    materialsData[base + 27] = m.specularIntensity;

    // M7: uvScale.xy, uvOffset.xy
    materialsData[base + 28] = m.uvScale[0];
    materialsData[base + 29] = m.uvScale[1];
    materialsData[base + 30] = m.uvOffset[0];
    materialsData[base + 31] = m.uvOffset[1];
  }

  return {
    materialsData,
    materialsWidth,
    materialsHeight,
    materialCount: materials.length,
    texArrayData,
    texLayerSize: TEX_LAYER_SIZE,
    texLayerCount,
    textureCount: queuedLayers.length,
  };
}

export function collectPathTracerLights(snapshot: SceneSnapshot): {
  lightsData: Float32Array;
  lightCount: number;
  lights: SceneLightDescriptor[];
} {
  const byId = new Map<string, SceneNode>();
  for (const n of snapshot.nodes) byId.set(n.id, n);

  const worldMatrices = computeNodeWorldMatrices(snapshot.nodes);
  const lights: SceneLightDescriptor[] = [];

  const colorTmp = new THREE.Color();
  const posTmp = new THREE.Vector3();
  const quatTmp = new THREE.Quaternion();
  const scaleTmp = new THREE.Vector3();

  for (const node of snapshot.nodes) {
    if (!isNodeEffectivelyVisible(node, byId)) continue;
    if (!isLightNodeType(node.type) || !node.light) continue;

    const worldMat = worldMatrices.get(node.id) ?? new THREE.Matrix4();
    worldMat.decompose(posTmp, quatTmp, scaleTmp);
    const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(quatTmp).normalize();
    const tangentU = new THREE.Vector3(1, 0, 0).applyQuaternion(quatTmp).normalize();
    const tangentV = new THREE.Vector3(0, 1, 0).applyQuaternion(quatTmp).normalize();
    colorTmp.set(node.light.color);

    lights.push({
      id: node.id,
      type: node.type as SceneLightDescriptor['type'],
      position: [posTmp.x, posTmp.y, posTmp.z],
      direction: [dir.x, dir.y, dir.z],
      tangentU: [tangentU.x, tangentU.y, tangentU.z],
      tangentV: [tangentV.x, tangentV.y, tangentV.z],
      color: [colorTmp.r, colorTmp.g, colorTmp.b],
      intensity: node.light.intensity,
      distance: node.light.distance,
      angleRad: THREE.MathUtils.degToRad(node.light.angle ?? 32),
      penumbra: node.light.penumbra ?? 0.45,
      width: (node.light.width ?? 2.4) * Math.max(0.25, Math.abs(scaleTmp.x)),
      height: (node.light.height ?? 1.6) * Math.max(0.25, Math.abs(scaleTmp.y)),
      softness: node.light.softness ?? (node.type === 'directionalLight' ? 0.04 : 0.16),
      castShadow: node.light.castShadow ?? true,
    });
  }

  const MAX_LIGHTS = 16;
  const clampedLightCount = Math.min(lights.length, MAX_LIGHTS);
  const lightsData = new Float32Array(MAX_LIGHTS * 6 * 4);
  for (let i = 0; i < clampedLightCount; i++) {
    const l = lights[i];
    const base = i * 24;
    const typeId =
      l.type === 'pointLight'
        ? 0
        : l.type === 'directionalLight'
          ? 1
          : l.type === 'spotLight'
            ? 2
            : 3;
    lightsData[base + 0] = l.position[0];
    lightsData[base + 1] = l.position[1];
    lightsData[base + 2] = l.position[2];
    lightsData[base + 3] = typeId;

    lightsData[base + 4] = l.direction[0];
    lightsData[base + 5] = l.direction[1];
    lightsData[base + 6] = l.direction[2];
    lightsData[base + 7] = l.intensity;

    lightsData[base + 8] = l.color[0];
    lightsData[base + 9] = l.color[1];
    lightsData[base + 10] = l.color[2];
    lightsData[base + 11] = l.distance;

    lightsData[base + 12] = l.type === 'areaLight' ? l.width : Math.cos(l.angleRad);
    lightsData[base + 13] = l.type === 'areaLight' ? l.height : l.penumbra;
    lightsData[base + 14] = l.softness;
    lightsData[base + 15] = l.castShadow ? 1 : 0;

    lightsData[base + 16] = l.tangentU[0];
    lightsData[base + 17] = l.tangentU[1];
    lightsData[base + 18] = l.tangentU[2];
    lightsData[base + 19] = 0;

    lightsData[base + 20] = l.tangentV[0];
    lightsData[base + 21] = l.tangentV[1];
    lightsData[base + 22] = l.tangentV[2];
    lightsData[base + 23] = 0;
  }

  return {
    lightsData,
    lightCount: clampedLightCount,
    lights: lights.slice(0, clampedLightCount),
  };
}

function collectInstancesForScene(
  snapshot: SceneSnapshot,
  assetRegistry: ModelAssetRegistry | null,
  primitiveCache: PrimitiveGeometryCache,
  lodLevel: GeometryLodLevel,
): {
  sources: BVHGeometrySource[];
  instances: BVHInstanceDescriptor[];
  originalTriangleCount: number;
  hasSimplifiableGeometry: boolean;
} {
  const byId = new Map<string, SceneNode>();
  for (const n of snapshot.nodes) byId.set(n.id, n);

  const worldMatrices = computeNodeWorldMatrices(snapshot.nodes);
  const sourcesMap = new Map<string, BVHGeometrySource>();
  const instances: BVHInstanceDescriptor[] = [];

  let matCursor = 0;
  let originalTriangleCount = 0;
  let hasSimplifiableGeometry = false;

  for (const node of snapshot.nodes) {
    if (!isNodeEffectivelyVisible(node, byId)) continue;
    if (isLightNodeType(node.type) || node.type === 'group' || node.type === 'camera') continue;

    const worldMat = worldMatrices.get(node.id) ?? new THREE.Matrix4();

    if (node.type === 'model' && node.modelAsset && assetRegistry) {
      const asset = assetRegistry.get(node.modelAsset.assetId);
      if (!asset) continue;

      for (let partIdx = 0; partIdx < asset.parts.length; partIdx++) {
        const part = asset.parts[partIdx];
        const lodSet = part.lodSet;
        const chosenGeo =
          lodLevel === 0 && lodSet
            ? lodSet.lod0
            : lodLevel === 1 && lodSet
              ? lodSet.lod1
              : part.geometry;
        const chosenSubmeshes =
          lodLevel === 0 && lodSet?.lod0Submeshes
            ? lodSet.lod0Submeshes
            : lodLevel === 1 && lodSet?.lod1Submeshes
              ? lodSet.lod1Submeshes
              : part.submeshes;

        originalTriangleCount += part.triangleCount;
        if (lodSet?.isSimplifiable) {
          hasSimplifiableGeometry = true;
        }

        const count = Math.max(1, part.materials.length);
        const partMatIndices: number[] = [];
        for (let m = 0; m < count; m++) {
          partMatIndices.push(matCursor++);
        }

        const geoKey = `${part.geometryKey}:lod${lodLevel}`;
        if (!sourcesMap.has(geoKey)) {
          const idxAttr = chosenGeo.getIndex();
          const posAttr = chosenGeo.getAttribute('position');
          const totalIndices = idxAttr ? idxAttr.count : (posAttr?.count ?? 0);
          const safeSubmeshes =
            chosenSubmeshes && chosenSubmeshes.length > 0 && count > 1
              ? chosenSubmeshes
              : [{ startIndex: 0, count: totalIndices, materialIndex: 0 }];
          sourcesMap.set(geoKey, {
            geometryKey: geoKey,
            geometry: chosenGeo,
            submeshes: safeSubmeshes,
          });
        }

        const partLocal = new THREE.Matrix4().fromArray(part.localMatrix);
        const partWorld = new THREE.Matrix4().multiplyMatrices(worldMat, partLocal);

        instances.push({
          instanceIndex: instances.length,
          nodeId: node.id,
          submeshIndex: partIdx,
          geometryKey: geoKey,
          worldMatrix: partWorld,
          materialIndices: partMatIndices,
        });
      }
      continue;
    }

    if (
      node.type === 'box' ||
      node.type === 'sphere' ||
      node.type === 'cylinder' ||
      node.type === 'cone' ||
      node.type === 'torus' ||
      node.type === 'plane'
    ) {
      const geo = primitiveCache.get(node.type);
      const geoKey = `prim:${node.type}`;
      originalTriangleCount += countGeometryTriangles(geo);

      if (!sourcesMap.has(geoKey)) {
        const idxAttr = geo.getIndex();
        const posAttr = geo.getAttribute('position');
        const totalIndices = idxAttr ? idxAttr.count : (posAttr?.count ?? 0);
        sourcesMap.set(geoKey, {
          geometryKey: geoKey,
          geometry: geo,
          submeshes: [{ startIndex: 0, count: totalIndices, materialIndex: 0 }],
        });
      }

      instances.push({
        instanceIndex: instances.length,
        nodeId: node.id,
        geometryKey: geoKey,
        worldMatrix: worldMat.clone(),
        materialIndices: [matCursor++],
      });
    }
  }

  return {
    sources: Array.from(sourcesMap.values()),
    instances,
    originalTriangleCount,
    hasSimplifiableGeometry,
  };
}

export function buildPackedSceneForPathTracer(
  snapshot: SceneSnapshot,
  assetRegistry: ModelAssetRegistry | null,
  primitiveCache: PrimitiveGeometryCache,
  options?: {
    textureRegistry?: PbrTextureRegistry | null;
    lodLevel?: GeometryLodLevel;
    blasCache?: Map<string, BLAS>;
  },
): PackedSceneForPathTracer {
  const lodLevel = options?.lodLevel ?? 2;
  const { sources, instances, originalTriangleCount, hasSimplifiableGeometry } =
    collectInstancesForScene(snapshot, assetRegistry, primitiveCache, lodLevel);

  const bvh = buildTwoLevelBVH(sources, instances, options?.blasCache);
  const gpuBvh = packBVHForGPU(bvh);

  const matPack = collectPathTracerMaterialsAndAtlas(
    snapshot,
    assetRegistry,
    options?.textureRegistry,
  );
  const lightPack = collectPathTracerLights(snapshot);
  const emissiveTriPack = buildEmissiveTriangleLightPack(bvh, matPack.materialsData, MAT_TEXELS);

  const totalMemoryBytes =
    gpuBvh.estimatedGpuBytes +
    matPack.materialsData.byteLength +
    matPack.texArrayData.byteLength +
    emissiveTriPack.emissiveTriData.byteLength;

  return {
    bvh,
    gpuBvh,
    lodLevel,
    originalTriangleCount,
    hasSimplifiableGeometry,
    ...matPack,
    ...lightPack,
    ...emissiveTriPack,
    totalMemoryBytes,
  };
}

/**
 * Fast transform-only update for interactive gizmo/inspector transform changes:
 * refits TLAS + updates GPU instance matrices without rebuilding BLAS or material atlas.
 */
export function updateSceneTransformsForPathTracer(
  snapshot: SceneSnapshot,
  assetRegistry: ModelAssetRegistry | null,
  primitiveCache: PrimitiveGeometryCache,
  prevPacked: PackedSceneForPathTracer,
): {
  packed: PackedSceneForPathTracer;
  nodesReallocated: boolean;
  instancesReallocated: boolean;
} {
  const { instances } = collectInstancesForScene(
    snapshot,
    assetRegistry,
    primitiveCache,
    prevPacked.lodLevel,
  );
  const nextBvh = updateTwoLevelBVHTransforms(prevPacked.bvh, instances);
  const repacked = repackTLASAndInstancesForGPU(nextBvh, prevPacked.gpuBvh);
  const lightPack = collectPathTracerLights(snapshot);
  const emissiveTriPack = buildEmissiveTriangleLightPack(
    nextBvh,
    prevPacked.materialsData,
    MAT_TEXELS,
  );

  const totalMemoryBytes =
    repacked.gpuBvh.estimatedGpuBytes +
    prevPacked.materialsData.byteLength +
    prevPacked.texArrayData.byteLength +
    emissiveTriPack.emissiveTriData.byteLength;

  return {
    packed: {
      ...prevPacked,
      bvh: nextBvh,
      gpuBvh: repacked.gpuBvh,
      ...lightPack,
      ...emissiveTriPack,
      totalMemoryBytes,
    },
    nodesReallocated: repacked.nodesReallocated,
    instancesReallocated: repacked.instancesReallocated,
  };
}

function descriptorToPackedMaterial(
  desc: ImportedMaterialDescriptor,
  assetId: string,
  textureSlotByKey: Map<string, number>,
): PackedMaterialEntry {
  const lookup = (slotKey: PbrTextureSlotKey, fallbackId?: string | null): number => {
    const id = desc.textures?.[slotKey] ?? fallbackId;
    if (!id) return -1;
    return textureSlotByKey.get(`${assetId}:${id}`) ?? -1;
  };

  return {
    color: desc.color,
    roughness: Math.min(1, Math.max(0, desc.roughness)),
    metalness: desc.metalness,
    transmission: desc.transmission,
    ior: desc.ior,
    opacity: desc.opacity ?? 1,
    emissive: desc.emissive,
    doubleSided: desc.doubleSided,
    slots: {
      baseColor: lookup('baseColor', desc.textureId),
      normal: lookup('normal'),
      roughness: lookup('roughness'),
      metalness: lookup('metalness'),
      ao: lookup('ao'),
      height: lookup('height'),
      opacity: lookup('opacity'),
      emissive: lookup('emissive'),
      specular: lookup('specular'),
    },
    normalStrength: desc.normalStrength ?? 1,
    aoIntensity: desc.aoIntensity ?? 1,
    heightScale: desc.heightScale ?? 0.04,
    specularColor: desc.specularColor ?? [1, 1, 1],
    specularIntensity: desc.specularIntensity ?? 0.5,
    uvScale: desc.uvScale ?? [1, 1],
    uvOffset: desc.uvOffset ?? [0, 0],
  };
}
