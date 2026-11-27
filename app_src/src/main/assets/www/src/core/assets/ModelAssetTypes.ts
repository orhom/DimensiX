import type * as THREE from 'three';
import type { MeshLodSet } from '../geometry/MeshLodSystem';
import type { ModelFormat, PbrTextureSlotKey } from '../scene/SceneNode';
import type { MaterialValidationIssue } from './MaterialValidation';

export interface ImportedTextureData {
  id: string;
  width: number;
  height: number;
  rgba: Uint8Array;
}

export interface ImportedMaterialDescriptor {
  color: [number, number, number];
  roughness: number;
  metalness: number;
  transmission: number;
  ior: number;
  emissive: [number, number, number];
  opacity: number;
  specularIntensity: number;
  specularColor: [number, number, number];
  normalStrength: number;
  aoIntensity: number;
  heightScale: number;
  doubleSided: boolean;
  uvScale: [number, number];
  uvOffset: [number, number];
  textureId: string | null;
  textures?: Partial<Record<PbrTextureSlotKey, string>>;
}

export interface ImportedMeshPart {
  name: string;
  geometryKey: string;
  localMatrix: number[]; // 16-element column-major matrix relative to normalized asset root
  geometry: THREE.BufferGeometry;
  lodSet?: MeshLodSet;
  materials: ImportedMaterialDescriptor[];
  submeshes: Array<{
    startIndex: number;
    count: number;
    materialIndex: number;
  }>;
  triangleCount: number;
}

export interface ImportedAsset {
  assetId: string;
  fileName: string;
  format: ModelFormat;
  rootObject: THREE.Group;
  parts: ImportedMeshPart[];
  textures: ImportedTextureData[];
  meshCount: number;
  triangleCount: number;
  partNames: string[];
  loadTimeMs?: number;
  rawBufferBase64?: string;
  validationIssues?: MaterialValidationIssue[];
}
