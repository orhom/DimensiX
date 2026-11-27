import type { PbrTextureRegistry } from './PbrTextureRegistry';
import type { ImportedAsset, ImportedMaterialDescriptor } from './ModelAssetTypes';
import {
  ALL_PBR_TEXTURE_SLOTS,
  type MaterialData,
  type PbrTextureSlotKey,
  type SceneNode,
} from '../scene/SceneNode';

export type MaterialValidationSeverity = 'info' | 'warning' | 'error';

export interface MaterialValidationIssue {
  code:
    | 'UNEXPECTED_EMISSIVE'
    | 'EMISSIVE_MAP_ZERO_INTENSITY'
    | 'MISSING_TEXTURE'
    | 'INVALID_SCALAR'
    | 'WHITE_OVERRIDE_RISK';
  severity: MaterialValidationSeverity;
  message: string;
  slot?: PbrTextureSlotKey;
  submeshIndex?: number;
}

export interface TextureSlotDebugEntry {
  slot: PbrTextureSlotKey;
  binding: 'bound' | 'unbound';
  source: 'user' | 'imported' | 'none';
  loadStatus: 'loaded' | 'missing' | 'empty';
  texId: string | null;
  name: string;
  width: number;
  height: number;
  colorSpace: 'sRGB' | 'Linear';
  wrapMode: 'Repeat';
  error?: string;
}

export interface MaterialDiagnosticsReport {
  issues: MaterialValidationIssue[];
  textureSlots: TextureSlotDebugEntry[];
  hasAbnormalEmission: boolean;
}

const SRGB_TEXTURE_SLOTS: ReadonlySet<PbrTextureSlotKey> = new Set([
  'baseColor',
  'emissive',
  'specular',
]);

export function getSlotColorSpace(slot: PbrTextureSlotKey): 'sRGB' | 'Linear' {
  return SRGB_TEXTURE_SLOTS.has(slot) ? 'sRGB' : 'Linear';
}

export function isNearBlackRgb(rgb: readonly [number, number, number], eps = 1e-4): boolean {
  return Math.max(rgb[0], rgb[1], rgb[2]) <= eps;
}

/**
 * Sanitizes imported emissive RGB and intensity so non-emissive or legacy materials
 * never become accidentally self-illuminated.
 */
export function sanitizeImportedEmissive(
  rawRgb: readonly [number, number, number],
  rawIntensity: number | undefined,
  options?: { isUnlit?: boolean; hasEmissiveMap?: boolean },
): {
  emissive: [number, number, number];
  wasSanitized: boolean;
} {
  const safeIntensity =
    typeof rawIntensity === 'number' && Number.isFinite(rawIntensity) && rawIntensity >= 0
      ? rawIntensity
      : 1;

  const r = Number.isFinite(rawRgb[0]) && rawRgb[0] > 0 ? rawRgb[0] : 0;
  const g = Number.isFinite(rawRgb[1]) && rawRgb[1] > 0 ? rawRgb[1] : 0;
  const b = Number.isFinite(rawRgb[2]) && rawRgb[2] > 0 ? rawRgb[2] : 0;

  // Unlit materials (e.g. MeshBasicMaterial) do not emit light into path tracing unless genuinely emissive
  if (options?.isUnlit) {
    return {
      emissive: [0, 0, 0],
      wasSanitized: Math.max(r, g, b) > 1e-4,
    };
  }

  // If intensity is 0 or RGB is near-black, guarantee strictly zero emission
  if (safeIntensity <= 1e-5 || isNearBlackRgb([r, g, b])) {
    return {
      emissive: [0, 0, 0],
      wasSanitized: false,
    };
  }

  return {
    emissive: [r * safeIntensity, g * safeIntensity, b * safeIntensity],
    wasSanitized: false,
  };
}

export function validateImportedMaterialDescriptor(
  desc: ImportedMaterialDescriptor,
  assetTexturesById?: Map<string, { width: number; height: number; name?: string }>,
  submeshIndex?: number,
): MaterialValidationIssue[] {
  const issues: MaterialValidationIssue[] = [];

  if (
    !Number.isFinite(desc.roughness) ||
    desc.roughness < 0 ||
    desc.roughness > 1 ||
    !Number.isFinite(desc.metalness) ||
    desc.metalness < 0 ||
    desc.metalness > 1 ||
    !Number.isFinite(desc.ior) ||
    desc.ior < 1
  ) {
    issues.push({
      code: 'INVALID_SCALAR',
      severity: 'warning',
      message: 'One or more PBR scalar values were out of physical bounds.',
      submeshIndex,
    });
  }

  const hasEmissiveMap = Boolean(desc.textures?.emissive);
  const emZero = isNearBlackRgb(desc.emissive);
  if (hasEmissiveMap && emZero) {
    issues.push({
      code: 'EMISSIVE_MAP_ZERO_INTENSITY',
      severity: 'info',
      slot: 'emissive',
      submeshIndex,
      message: 'Emissive map is present with zero emissive factor (emission disabled).',
    });
  } else if (!emZero && !hasEmissiveMap && Math.max(...desc.emissive) > 0.01) {
    issues.push({
      code: 'UNEXPECTED_EMISSIVE',
      severity: 'info',
      slot: 'emissive',
      submeshIndex,
      message: 'Imported material contains a non-zero emissive factor.',
    });
  }

  const checkTex = (slot: PbrTextureSlotKey, texId?: string | null) => {
    if (!texId || !assetTexturesById) return;
    if (!assetTexturesById.has(texId)) {
      issues.push({
        code: 'MISSING_TEXTURE',
        severity: 'error',
        slot,
        submeshIndex,
        message: `Imported ${slot} texture "${texId}" is missing from asset registry.`,
      });
    }
  };

  checkTex('baseColor', desc.textures?.baseColor ?? desc.textureId);
  for (const slot of ALL_PBR_TEXTURE_SLOTS) {
    if (slot === 'baseColor') continue;
    checkTex(slot, desc.textures?.[slot]);
  }

  return issues;
}

export function buildMaterialDiagnostics(options: {
  node: SceneNode;
  submeshIndex: number | null;
  asset?: ImportedAsset | null;
  textureRegistry?: PbrTextureRegistry | null;
}): MaterialDiagnosticsReport {
  const { node, submeshIndex, asset, textureRegistry } = options;
  const issues: MaterialValidationIssue[] = [];
  const textureSlots: TextureSlotDebugEntry[] = [];

  const targetSubIdx =
    node.type === 'model'
      ? submeshIndex !== null && submeshIndex >= 0
        ? submeshIndex
        : 0
      : null;

  const part = targetSubIdx !== null ? asset?.parts[targetSubIdx] : undefined;
  const importedDesc = part?.materials[0];

  const activeMat: MaterialData | undefined =
    node.type === 'model' && submeshIndex !== null && submeshIndex >= 0
      ? node.submeshMaterials?.[submeshIndex] ?? node.material
      : node.material;

  const assetTexById = new Map<string, { width: number; height: number; name: string }>();
  if (asset) {
    for (const tex of asset.textures) {
      assetTexById.set(tex.id, {
        width: tex.width,
        height: tex.height,
        name: tex.id,
      });
    }
  }

  if (importedDesc) {
    issues.push(
      ...validateImportedMaterialDescriptor(importedDesc, assetTexById, targetSubIdx ?? undefined),
    );
  }

  if (activeMat) {
    const checkFinite01 = (v: number | undefined, label: string) => {
      if (v !== undefined && (!Number.isFinite(v) || v < 0 || v > 1)) {
        issues.push({
          code: 'INVALID_SCALAR',
          severity: 'warning',
          message: `${label} is outside [0, 1] (${String(v)}).`,
        });
      }
    };
    checkFinite01(activeMat.roughness, 'Roughness');
    checkFinite01(activeMat.metalness, 'Metalness');
    checkFinite01(activeMat.opacity, 'Opacity');
    checkFinite01(activeMat.transmission, 'Transmission');

    const emHex = (activeMat.emissive ?? '#000000').toUpperCase();
    const emInt = activeMat.emissiveIntensity ?? 0;
    if (emInt > 0 && emHex === '#000000') {
      issues.push({
        code: 'UNEXPECTED_EMISSIVE',
        severity: 'warning',
        slot: 'emissive',
        message: 'Glow intensity > 0 while emissive color is #000000.',
      });
    }
    if (activeMat.textures?.emissive && emInt <= 0) {
      issues.push({
        code: 'EMISSIVE_MAP_ZERO_INTENSITY',
        severity: 'info',
        slot: 'emissive',
        message: 'Emissive texture attached with Glow Intensity = 0 (emission off).',
      });
    }
    if (
      node.type === 'model' &&
      activeMat.useSubmeshMaterials === false &&
      !activeMat.overriddenFields &&
      activeMat.color.toUpperCase() === '#FFFFFF'
    ) {
      issues.push({
        code: 'WHITE_OVERRIDE_RISK',
        severity: 'warning',
        message: 'Full model override active with #FFFFFF base color.',
      });
    }
  }

  for (const slot of ALL_PBR_TEXTURE_SLOTS) {
    const userTexId = activeMat?.textures?.[slot];
    const importedTexId =
      slot === 'baseColor'
        ? importedDesc?.textures?.baseColor ?? importedDesc?.textureId ?? null
        : importedDesc?.textures?.[slot] ?? null;
    const colorSpace = getSlotColorSpace(slot);

    if (userTexId) {
      const regAsset = textureRegistry?.get(userTexId) ?? null;
      if (regAsset) {
        textureSlots.push({
          slot,
          binding: 'bound',
          source: 'user',
          loadStatus: 'loaded',
          texId: userTexId,
          name: regAsset.name,
          width: regAsset.width,
          height: regAsset.height,
          colorSpace,
          wrapMode: 'Repeat',
        });
      } else {
        issues.push({
          code: 'MISSING_TEXTURE',
          severity: 'error',
          slot,
          message: `User texture "${userTexId}" for ${slot} is not loaded in TextureRegistry.`,
        });
        textureSlots.push({
          slot,
          binding: 'bound',
          source: 'user',
          loadStatus: 'missing',
          texId: userTexId,
          name: userTexId,
          width: 0,
          height: 0,
          colorSpace,
          wrapMode: 'Repeat',
          error: 'Asset missing or still hydrating',
        });
      }
      continue;
    }

    if (importedTexId) {
      const embTex = assetTexById.get(importedTexId);
      if (embTex) {
        textureSlots.push({
          slot,
          binding: 'bound',
          source: 'imported',
          loadStatus: 'loaded',
          texId: importedTexId,
          name: embTex.name,
          width: embTex.width,
          height: embTex.height,
          colorSpace,
          wrapMode: 'Repeat',
        });
      } else {
        textureSlots.push({
          slot,
          binding: 'bound',
          source: 'imported',
          loadStatus: 'missing',
          texId: importedTexId,
          name: importedTexId,
          width: 0,
          height: 0,
          colorSpace,
          wrapMode: 'Repeat',
          error: 'Embedded model texture missing',
        });
      }
      continue;
    }

    textureSlots.push({
      slot,
      binding: 'unbound',
      source: 'none',
      loadStatus: 'empty',
      texId: null,
      name: '',
      width: 0,
      height: 0,
      colorSpace,
      wrapMode: 'Repeat',
    });
  }

  const hasAbnormalEmission = issues.some(
    (i) => i.code === 'UNEXPECTED_EMISSIVE' && i.severity !== 'info',
  );

  return {
    issues,
    textureSlots,
    hasAbnormalEmission,
  };
}
