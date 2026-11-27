import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Bug,
  ChevronDown,
  ChevronRight,
  Copy,
  ImagePlus,
  Layers,
  Link2,
  Lock,
  RotateCcw,
  Sparkles,
  Trash2,
  Unlink2,
  Unlock,
  Upload,
  Video,
  X,
} from 'lucide-react';
import {
  ALL_PBR_TEXTURE_SLOTS,
  type MaterialData,
  type PbrTextureSlotKey,
  type SceneNode,
  type Vec3,
} from '../../core/scene/SceneNode';
import {
  clampRepeatSlider,
  computeLockedUvScale,
  DEFAULT_UV_SCALE,
  formatRepeatDisplay,
  sanitizeRepeatValue,
  SLIDER_REPEAT_MAX,
  SLIDER_REPEAT_MIN,
} from '../../core/rendering/TextureTilingMath';
import { linearRgbToHex } from '../../core/rendering/UnifiedLightingSystem';
import type { EditorEngine } from '../../core/editor/EditorEngine';
import { useEditor } from '../context/EditorContext';

function rgb01ToHex(rgb?: [number, number, number]): string {
  return rgb ? linearRgbToHex(rgb) : '#FFFFFF';
}

function resolveSubmeshBaseline(
  engine: EditorEngine,
  node: SceneNode,
  subIdx: number,
): Partial<MaterialData> | undefined {
  if (node.type !== 'model' || !node.modelAsset) return undefined;
  const asset = engine.modelRegistry.get(node.modelAsset.assetId);
  const part = asset?.parts[subIdx];
  const mat = part?.materials[0];
  if (!mat) return undefined;
  const baselineTextures =
    mat.textures || mat.textureId
      ? {
          ...(mat.textures ?? {}),
          ...(mat.textureId && !mat.textures?.baseColor ? { baseColor: mat.textureId } : {}),
        }
      : undefined;
  const maxEm = Math.max(mat.emissive[0] ?? 0, mat.emissive[1] ?? 0, mat.emissive[2] ?? 0);
  return {
    color: rgb01ToHex(mat.color),
    roughness: mat.roughness,
    metalness: mat.metalness,
    transmission: mat.transmission,
    ior: mat.ior,
    emissive: maxEm > 1e-4 ? rgb01ToHex(mat.emissive) : '#000000',
    emissiveIntensity: maxEm > 1e-4 ? 1 : 0,
    opacity: mat.opacity,
    specularIntensity: mat.specularIntensity,
    specularColor: rgb01ToHex(mat.specularColor),
    normalStrength: mat.normalStrength,
    aoIntensity: mat.aoIntensity,
    heightScale: mat.heightScale,
    doubleSided: mat.doubleSided,
    uvScale: { x: mat.uvScale[0] ?? 1, y: mat.uvScale[1] ?? 1 },
    uvOffset: { x: mat.uvOffset[0] ?? 0, y: mat.uvOffset[1] ?? 0 },
    textures: baselineTextures,
  };
}

export function PropertiesPanel() {
  const {
    engine,
    snapshot,
    selectedNode,
    selectedSubmeshIndex,
    renderSettings,
    textureRevision,
    t,
  } = useEditor();
  const [nameDraft, setNameDraft] = useState(selectedNode?.name ?? '');
  const [debuggerOpen, setDebuggerOpen] = useState(false);

  useEffect(() => {
    setNameDraft(selectedNode?.name ?? '');
  }, [selectedNode?.id, selectedNode?.name]);

  if (!selectedNode) {
    return (
      <div
        className="flex flex-col items-center justify-center h-full p-6 text-center space-y-2"
        data-testid="dimensix-inspector-empty"
      >
        <p className="text-sm font-medium text-slate-300">{t.noSelectionTitle}</p>
        <p className="text-xs text-slate-500 max-w-[220px] leading-relaxed">{t.noSelectionHint}</p>
      </div>
    );
  }

  const commitName = () => {
    if (nameDraft.trim() && nameDraft.trim() !== selectedNode.name) {
      engine.renameNode(selectedNode.id, nameDraft.trim());
    } else {
      setNameDraft(selectedNode.name);
    }
  };

  const availableGroups = snapshot.nodes.filter(
    (n) => n.type === 'group' && n.id !== selectedNode.id,
  );

  const handleVectorChange = (
    channel: 'position' | 'rotation' | 'scale',
    axis: keyof Vec3,
    raw: string,
  ) => {
    const parsed = parseFloat(raw);
    if (Number.isNaN(parsed)) return;
    engine.updateTransform(selectedNode.id, {
      [channel]: { [axis]: parsed },
    });
  };

  const editingSubmeshIndex =
    selectedNode.type === 'model' &&
    selectedSubmeshIndex !== null &&
    selectedSubmeshIndex >= 0
      ? selectedSubmeshIndex
      : null;

  const submeshBaseline =
    editingSubmeshIndex !== null
      ? resolveSubmeshBaseline(engine, selectedNode, editingSubmeshIndex)
      : undefined;

  const modelSub0Baseline =
    selectedNode.type === 'model' && editingSubmeshIndex === null
      ? resolveSubmeshBaseline(engine, selectedNode, 0)
      : undefined;

  const submeshHasOverride =
    editingSubmeshIndex !== null &&
    Boolean(selectedNode.submeshMaterials && editingSubmeshIndex in selectedNode.submeshMaterials);

  const activeMaterial: MaterialData | undefined =
    editingSubmeshIndex !== null
      ? {
          color: submeshBaseline?.color ?? selectedNode.material?.color ?? '#FFFFFF',
          roughness: submeshBaseline?.roughness ?? selectedNode.material?.roughness ?? 0.42,
          metalness: submeshBaseline?.metalness ?? selectedNode.material?.metalness ?? 0.25,
          wireframe: selectedNode.material?.wireframe ?? false,
          transmission: submeshBaseline?.transmission ?? 0,
          ior: submeshBaseline?.ior ?? 1.5,
          emissive: submeshBaseline?.emissive ?? '#000000',
          emissiveIntensity: submeshBaseline?.emissiveIntensity ?? 0,
          opacity: submeshBaseline?.opacity ?? 1,
          specularIntensity: submeshBaseline?.specularIntensity ?? 0.5,
          specularColor: submeshBaseline?.specularColor ?? '#FFFFFF',
          normalStrength: submeshBaseline?.normalStrength ?? 1,
          aoIntensity: submeshBaseline?.aoIntensity ?? 1,
          heightScale: submeshBaseline?.heightScale ?? 0.04,
          doubleSided: submeshBaseline?.doubleSided ?? false,
          uvScale: submeshBaseline?.uvScale ?? { x: 1, y: 1 },
          uvOffset: submeshBaseline?.uvOffset ?? { x: 0, y: 0 },
          ...(selectedNode.submeshMaterials?.[editingSubmeshIndex] ?? {}),
        }
      : selectedNode.material && modelSub0Baseline
        ? (() => {
            const m = selectedNode.material;
            const ov = m.overriddenFields;
            const preserveSub = m.useSubmeshMaterials !== false || Boolean(m.overriddenFields);
            return {
              ...m,
              color:
                preserveSub && !ov?.color && modelSub0Baseline.color
                  ? modelSub0Baseline.color
                  : m.color,
              roughness:
                preserveSub && !ov?.roughness && modelSub0Baseline.roughness !== undefined
                  ? modelSub0Baseline.roughness
                  : m.roughness,
              metalness:
                preserveSub && !ov?.metalness && modelSub0Baseline.metalness !== undefined
                  ? modelSub0Baseline.metalness
                  : m.metalness,
              transmission:
                preserveSub && !ov?.transmission && modelSub0Baseline.transmission !== undefined
                  ? modelSub0Baseline.transmission
                  : m.transmission,
              ior:
                preserveSub && !ov?.ior && modelSub0Baseline.ior !== undefined
                  ? modelSub0Baseline.ior
                  : m.ior,
              emissive:
                preserveSub && !ov?.emissive && modelSub0Baseline.emissive
                  ? modelSub0Baseline.emissive
                  : m.emissive,
              emissiveIntensity:
                preserveSub && !ov?.emissiveIntensity && modelSub0Baseline.emissiveIntensity !== undefined
                  ? modelSub0Baseline.emissiveIntensity
                  : m.emissiveIntensity,
              opacity:
                preserveSub && !ov?.opacity && modelSub0Baseline.opacity !== undefined
                  ? modelSub0Baseline.opacity
                  : m.opacity,
            };
          })()
        : selectedNode.material;

  const materialDiagnostics = activeMaterial
    ? engine.getMaterialDiagnostics(selectedNode.id, editingSubmeshIndex)
    : null;

  const applyMaterialPatch = (patch: Partial<MaterialData>) => {
    if (editingSubmeshIndex !== null) {
      engine.updateSubmeshMaterial(selectedNode.id, editingSubmeshIndex, patch, submeshBaseline);
    } else {
      engine.updateMaterial(selectedNode.id, patch);
    }
  };

  const applyMaterialTexture = (slot: PbrTextureSlotKey, file: File | null) => {
    if (editingSubmeshIndex !== null) {
      return engine.updateSubmeshMaterialTexture(
        selectedNode.id,
        editingSubmeshIndex,
        slot,
        file,
        submeshBaseline,
      );
    }
    return engine.updateMaterialTexture(selectedNode.id, slot, file);
  };

  const editingPartName =
    editingSubmeshIndex !== null
      ? selectedNode.modelAsset?.partNames[editingSubmeshIndex] || `Part ${editingSubmeshIndex + 1}`
      : null;

  return (
    <div className="flex flex-col h-full min-h-0" data-testid="dimensix-properties-panel">
      {/* Header */}
      <div className="px-3 py-2.5 border-b border-white/[0.08] flex items-center justify-between gap-2 shrink-0">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <h2 className="text-xs font-semibold text-slate-200 truncate">{t.inspector}</h2>
            {selectedNode.isScriptGenerated && (
              <span className="text-[9px] font-medium px-1.5 py-0.5 rounded bg-violet-500/15 border border-violet-500/30 text-violet-300 shrink-0">
                {t.scriptPanel.generatedBadge}
              </span>
            )}
          </div>
          <p className="text-[11px] text-slate-400 truncate">
            {t.nodeTypes[selectedNode.type]}
          </p>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => engine.toggleLocked(selectedNode.id)}
            aria-label={selectedNode.locked ? t.unlock : t.lock}
            title={selectedNode.locked ? t.unlock : t.lock}
            className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg hover:bg-white/[0.06] text-slate-300"
          >
            {selectedNode.locked ? (
              <Lock className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
            ) : (
              <Unlock className="w-3.5 h-3.5" aria-hidden="true" />
            )}
          </button>
          <button
            type="button"
            onClick={() => engine.duplicateNode(selectedNode.id)}
            aria-label={t.duplicate}
            title={t.duplicate}
            className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg hover:bg-white/[0.06] text-violet-300"
          >
            <Copy className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => engine.removeNode(selectedNode.id)}
            aria-label={`${t.delete} ${selectedNode.name}`}
            title={t.delete}
            className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg hover:bg-red-500/15 text-red-400"
          >
            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Scrollable Inspector Body */}
      <div className="flex-1 overflow-y-auto dx-scroll p-3 space-y-4">
        {/* Identity & Parent */}
        <div className="space-y-2.5">
          <div>
            <label
              htmlFor="inspector-node-name"
              className="block text-[11px] font-medium text-slate-400 mb-1"
            >
              {t.name}
            </label>
            <input
              id="inspector-node-name"
              type="text"
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value)}
              onBlur={commitName}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  commitName();
                  (e.target as HTMLInputElement).blur();
                }
              }}
              className="w-full h-9 px-2.5 rounded-lg bg-[#0B0E17] border border-white/[0.1] text-xs text-white focus:outline-none focus:border-violet-500"
            />
          </div>

          <div>
            <label
              htmlFor="inspector-parent-select"
              className="block text-[11px] font-medium text-slate-400 mb-1"
            >
              {t.parentGroup}
            </label>
            <select
              id="inspector-parent-select"
              value={selectedNode.parentId ?? ''}
              onChange={(e) => engine.reparentNode(selectedNode.id, e.target.value || null)}
              className="w-full h-9 px-2.5 rounded-lg bg-[#0B0E17] border border-white/[0.1] text-xs text-slate-200 focus:outline-none focus:border-violet-500"
            >
              <option value="">{t.rootLevel}</option>
              {availableGroups.map((group) => (
                <option key={group.id} value={group.id}>
                  {group.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Imported Model Metadata & Clickable Sub-parts */}
        {selectedNode.modelAsset && (
          <div className="pt-3 border-t border-white/[0.08] space-y-2">
            <h3 className="text-xs font-semibold text-slate-200">{t.modelInfo}</h3>
            <div className="rounded-xl bg-[#0B0E17] border border-white/[0.06] p-2.5 space-y-1.5 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-400">{t.modelFormat}</span>
                <span className="font-mono uppercase text-cyan-300" dir="ltr">
                  .{selectedNode.modelAsset.format}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-400">{t.modelMeshes}</span>
                <span className="font-mono tabular-nums text-slate-200">
                  {selectedNode.modelAsset.meshCount}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-400">{t.modelTriangles}</span>
                <span className="font-mono tabular-nums text-slate-200">
                  {selectedNode.modelAsset.triangleCount.toLocaleString()}
                </span>
              </div>

              {selectedNode.modelAsset.partNames.length > 0 && (
                <div className="pt-2 border-t border-white/[0.06] space-y-1.5">
                  <div className="flex items-center gap-1 text-[10px] text-slate-400">
                    <Layers className="w-3 h-3 text-amber-400 shrink-0" aria-hidden="true" />
                    <span>{t.pbrMaterials.submeshPartsTitle}</span>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {selectedNode.modelAsset.partNames.map((partName, idx) => {
                      const isPartActive = editingSubmeshIndex === idx;
                      const isOverridden = Boolean(selectedNode.submeshMaterials?.[idx]);
                      return (
                        <button
                          key={`${partName}_${idx}`}
                          type="button"
                          data-testid={`model-submesh-chip-${idx}`}
                          onClick={() =>
                            engine.selectNode(
                              selectedNode.id,
                              isPartActive ? null : idx,
                            )
                          }
                          className={`min-h-[26px] px-2 rounded-md text-[10px] font-medium border transition-colors ${
                            isPartActive
                              ? 'bg-amber-400/20 border-amber-400 text-amber-200'
                              : isOverridden
                                ? 'bg-cyan-500/15 border-cyan-500/40 text-cyan-200 hover:border-cyan-400'
                                : 'bg-[#141926] border-white/[0.08] text-slate-300 hover:text-white'
                          }`}
                        >
                          {partName}
                        </button>
                      );
                    })}
                  </div>
                  <p className="text-[10px] text-slate-500 leading-snug">
                    {t.pbrMaterials.doubleTapSubmeshHint}
                  </p>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Transform Section */}
        <div className="pt-3 border-t border-white/[0.08] space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-slate-200">{t.transform}</h3>
            <button
              type="button"
              onClick={() => engine.resetTransform(selectedNode.id)}
              disabled={selectedNode.locked}
              className="min-h-[28px] px-2 rounded-md text-[11px] text-cyan-400 hover:bg-cyan-500/10 flex items-center gap-1 disabled:opacity-40"
            >
              <RotateCcw className="w-3 h-3" aria-hidden="true" />
              <span>{t.resetTransform}</span>
            </button>
          </div>

          <Vec3InputRow
            label={t.position}
            value={selectedNode.transform.position}
            step={0.1}
            disabled={selectedNode.locked}
            onChange={(axis, val) => handleVectorChange('position', axis, val)}
          />

          <Vec3InputRow
            label={t.rotation}
            value={selectedNode.transform.rotation}
            step={5}
            disabled={selectedNode.locked}
            onChange={(axis, val) => handleVectorChange('rotation', axis, val)}
          />

          <Vec3InputRow
            label={t.scale}
            value={selectedNode.transform.scale}
            step={0.1}
            disabled={selectedNode.locked}
            onChange={(axis, val) => handleVectorChange('scale', axis, val)}
          />
        </div>

        {/* PBR Materials & Glow Section */}
        {activeMaterial && (
          <div
            className="pt-3 border-t border-white/[0.08] space-y-3"
            data-testid="dimensix-materials-section"
            data-texture-revision={textureRevision}
          >
            {/* Active Sub-Mesh Editing Banner */}
            {editingSubmeshIndex !== null && (
              <div
                className="rounded-xl bg-amber-400/10 border border-amber-400/40 p-2.5 space-y-2"
                data-testid="pbr-submesh-banner"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <span className="block text-[10px] font-semibold uppercase text-amber-300">
                      {t.pbrMaterials.submeshBannerPrefix}
                    </span>
                    <span className="block text-xs font-medium text-white truncate">
                      #{editingSubmeshIndex + 1} · {editingPartName}
                    </span>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    data-testid="pbr-back-to-full-model"
                    onClick={() => engine.selectNode(selectedNode.id, null)}
                    className="min-h-[28px] px-2.5 rounded-lg bg-[#0B0E17] hover:bg-white/[0.08] border border-white/[0.15] text-[11px] font-medium text-amber-200 flex items-center gap-1"
                  >
                    <ArrowLeft className="w-3 h-3" aria-hidden="true" />
                    <span>{t.pbrMaterials.backToFullModel}</span>
                  </button>
                  {submeshHasOverride && (
                    <button
                      type="button"
                      data-testid="pbr-restore-submesh"
                      onClick={() =>
                        engine.restoreSubmeshMaterial(selectedNode.id, editingSubmeshIndex)
                      }
                      className="min-h-[28px] px-2.5 rounded-lg bg-violet-500/20 hover:bg-violet-500/35 border border-violet-500/40 text-[11px] font-medium text-violet-200"
                    >
                      {t.pbrMaterials.restoreSubmeshDefault}
                    </button>
                  )}
                </div>
              </div>
            )}

            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-slate-200">
                {t.pbrMaterials.sectionTitle}
              </h3>
              {selectedNode.type === 'model' &&
                editingSubmeshIndex === null &&
                activeMaterial.useSubmeshMaterials === false && (
                  <button
                    type="button"
                    onClick={() => engine.restoreModelSubmeshMaterials(selectedNode.id)}
                    data-testid="pbr-restore-model-materials"
                    className="min-h-[26px] px-2 rounded-md text-[10px] font-medium bg-violet-500/15 hover:bg-violet-500/25 text-violet-200 border border-violet-500/35 transition-colors"
                  >
                    {t.pbrMaterials.restoreModelMaterials}
                  </button>
                )}
            </div>

            {/* Quick Physical Surface Presets */}
            <div className="space-y-1.5">
              <span className="block text-[11px] text-slate-400">{t.materialPresets}</span>
              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    applyMaterialPatch({
                      roughness: 0.72,
                      metalness: 0.05,
                      transmission: 0,
                      ior: 1.5,
                    })
                  }
                  className="min-h-[30px] rounded-lg bg-[#0B0E17] hover:bg-white/[0.06] border border-white/[0.08] text-[11px] text-slate-200"
                >
                  {t.presetMatte}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    applyMaterialPatch({
                      roughness: 0.06,
                      metalness: 0.98,
                      transmission: 0,
                      ior: 1.5,
                    })
                  }
                  className="min-h-[30px] rounded-lg bg-[#0B0E17] hover:bg-white/[0.06] border border-white/[0.08] text-[11px] text-cyan-200"
                >
                  {t.presetChrome}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    applyMaterialPatch({
                      roughness: 0.04,
                      metalness: 0.0,
                      transmission: 0.92,
                      ior: 1.52,
                    })
                  }
                  className="min-h-[30px] rounded-lg bg-[#0B0E17] hover:bg-white/[0.06] border border-white/[0.08] text-[11px] text-violet-200"
                >
                  {t.presetGlass}
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2">
              <label htmlFor="inspector-mat-color" className="text-xs text-slate-400">
                {t.color}
              </label>
              <div className="flex items-center gap-2" dir="ltr">
                <input
                  id="inspector-mat-color"
                  type="color"
                  value={activeMaterial.color}
                  onChange={(e) => applyMaterialPatch({ color: e.target.value })}
                  className="w-8 h-8 rounded-md bg-transparent border border-white/15 cursor-pointer"
                />
                <span className="text-xs font-mono tabular-nums text-slate-300 uppercase w-16">
                  {activeMaterial.color}
                </span>
              </div>
            </div>

            <RangeSliderRow
              id="inspector-mat-roughness"
              label={t.roughness}
              value={activeMaterial.roughness}
              min={0}
              max={1}
              step={0.02}
              onChange={(v) => applyMaterialPatch({ roughness: v })}
            />

            <RangeSliderRow
              id="inspector-mat-metalness"
              label={t.metalness}
              value={activeMaterial.metalness}
              min={0}
              max={1}
              step={0.02}
              onChange={(v) => applyMaterialPatch({ metalness: v })}
            />

            <RangeSliderRow
              id="inspector-mat-opacity"
              label={t.pbrMaterials.opacity}
              value={activeMaterial.opacity ?? 1}
              min={0}
              max={1}
              step={0.02}
              onChange={(v) => applyMaterialPatch({ opacity: v })}
            />

            <RangeSliderRow
              id="inspector-mat-transmission"
              label={t.transmission}
              value={activeMaterial.transmission ?? 0}
              min={0}
              max={1}
              step={0.02}
              onChange={(v) => applyMaterialPatch({ transmission: v })}
            />

            {(activeMaterial.transmission ?? 0) > 0.02 && (
              <RangeSliderRow
                id="inspector-mat-ior"
                label={t.ior}
                value={activeMaterial.ior ?? 1.5}
                min={1.0}
                max={2.5}
                step={0.02}
                onChange={(v) => applyMaterialPatch({ ior: v })}
              />
            )}

            <RangeSliderRow
              id="inspector-mat-normal-strength"
              label={t.pbrMaterials.normalStrength}
              value={activeMaterial.normalStrength ?? 1}
              min={0}
              max={3}
              step={0.05}
              onChange={(v) => applyMaterialPatch({ normalStrength: v })}
            />

            <RangeSliderRow
              id="inspector-mat-ao-intensity"
              label={t.pbrMaterials.aoIntensity}
              value={activeMaterial.aoIntensity ?? 1}
              min={0}
              max={2}
              step={0.05}
              onChange={(v) => applyMaterialPatch({ aoIntensity: v })}
            />

            <RangeSliderRow
              id="inspector-mat-height-scale"
              label={t.pbrMaterials.heightScale}
              value={activeMaterial.heightScale ?? 0.04}
              min={0}
              max={0.3}
              step={0.01}
              onChange={(v) => applyMaterialPatch({ heightScale: v })}
            />

            {/* Specular Controls */}
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="inspector-mat-specular-color" className="text-xs text-slate-400">
                {t.pbrMaterials.specularColor}
              </label>
              <div className="flex items-center gap-2" dir="ltr">
                <input
                  id="inspector-mat-specular-color"
                  type="color"
                  value={activeMaterial.specularColor ?? '#FFFFFF'}
                  onChange={(e) => applyMaterialPatch({ specularColor: e.target.value })}
                  className="w-7 h-7 rounded-md bg-transparent border border-white/15 cursor-pointer"
                />
                <span className="text-[11px] font-mono tabular-nums text-slate-300 uppercase w-16">
                  {activeMaterial.specularColor ?? '#FFFFFF'}
                </span>
              </div>
            </div>

            <RangeSliderRow
              id="inspector-mat-specular-intensity"
              label={t.pbrMaterials.specularIntensity}
              value={activeMaterial.specularIntensity ?? 0.5}
              min={0}
              max={1}
              step={0.02}
              onChange={(v) => applyMaterialPatch({ specularIntensity: v })}
            />

            {/* Advanced Glow & Bloom Controls */}
            <div className="rounded-xl bg-[#0B0E17] border border-cyan-500/25 p-2.5 space-y-2.5">
              <div className="flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-cyan-400 shrink-0" aria-hidden="true" />
                <span className="text-[11px] font-semibold text-cyan-200">
                  {t.pbrMaterials.glowIntensity}
                </span>
              </div>

              <RangeSliderRow
                id="inspector-mat-emissive-intensity"
                testId="pbr-glow-intensity"
                label={t.pbrMaterials.glowIntensity}
                value={activeMaterial.emissiveIntensity ?? 0}
                min={0}
                max={8}
                step={0.05}
                decimals={2}
                onChange={(v) => {
                  const currentEmissive = (activeMaterial.emissive ?? '#000000').toUpperCase();
                  if (v > 0 && currentEmissive === '#000000') {
                    applyMaterialPatch({ emissiveIntensity: v, emissive: '#38BDF8' });
                  } else {
                    applyMaterialPatch({ emissiveIntensity: v });
                  }
                }}
              />

              <div className="flex items-center justify-between gap-2">
                <label htmlFor="inspector-mat-emissive-color" className="text-xs text-slate-400">
                  {t.pbrMaterials.glowColor}
                </label>
                <div className="flex items-center gap-2" dir="ltr">
                  <input
                    id="inspector-mat-emissive-color"
                    data-testid="pbr-glow-color"
                    type="color"
                    value={activeMaterial.emissive ?? '#000000'}
                    onChange={(e) => applyMaterialPatch({ emissive: e.target.value })}
                    className="w-7 h-7 rounded-md bg-transparent border border-white/15 cursor-pointer"
                  />
                  <span className="text-[11px] font-mono tabular-nums text-slate-300 uppercase w-16">
                    {activeMaterial.emissive ?? '#000000'}
                  </span>
                </div>
              </div>

              <div className="pt-2 border-t border-white/[0.06] space-y-2">
                <span className="block text-[10px] font-medium text-slate-400">
                  {t.pbrMaterials.bloomQuickTitle}
                </span>
                <RangeSliderRow
                  id="inspector-bloom-intensity"
                  label={t.renderPanel.bloomIntensity}
                  value={renderSettings.bloomIntensity}
                  min={0}
                  max={2}
                  step={0.05}
                  onChange={(v) =>
                    engine.updateRenderSettings({
                      bloomEnabled: v > 0 ? true : renderSettings.bloomEnabled,
                      bloomIntensity: v,
                    })
                  }
                />
                <RangeSliderRow
                  id="inspector-bloom-threshold"
                  label={t.renderPanel.bloomThreshold}
                  value={renderSettings.bloomThreshold}
                  min={0.1}
                  max={2}
                  step={0.05}
                  onChange={(v) => engine.updateRenderSettings({ bloomThreshold: v })}
                />
                <RangeSliderRow
                  id="inspector-bloom-radius"
                  label={t.renderPanel.bloomRadius}
                  value={renderSettings.bloomRadius}
                  min={0}
                  max={1}
                  step={0.02}
                  onChange={(v) => engine.updateRenderSettings({ bloomRadius: v })}
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="flex items-center justify-between gap-2 min-h-[32px] cursor-pointer">
                <span className="text-xs text-slate-300">{t.pbrMaterials.doubleSided}</span>
                <input
                  type="checkbox"
                  checked={activeMaterial.doubleSided ?? false}
                  onChange={(e) => applyMaterialPatch({ doubleSided: e.target.checked })}
                  className="w-4 h-4 accent-cyan-400 rounded"
                />
              </label>

              <label className="flex items-center justify-between gap-2 min-h-[32px] cursor-pointer">
                <span className="text-xs text-slate-300">{t.wireframe}</span>
                <input
                  type="checkbox"
                  checked={activeMaterial.wireframe}
                  onChange={(e) => applyMaterialPatch({ wireframe: e.target.checked })}
                  className="w-4 h-4 accent-violet-500 rounded"
                />
              </label>
            </div>

            {/* Texture Repeat / Tiling (Synced across all PBR maps) */}
            <div
              className="pt-2 border-t border-white/[0.06] space-y-2.5"
              data-testid="pbr-texture-tiling-section"
            >
              <div className="flex items-center justify-between gap-1.5">
                <span className="text-[11px] font-semibold text-slate-200 truncate">
                  {t.pbrMaterials.uvTitle}
                </span>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    data-testid="pbr-uv-lock-aspect"
                    aria-pressed={activeMaterial.uvLockAspect ?? true}
                    onClick={() =>
                      applyMaterialPatch({
                        uvLockAspect: !(activeMaterial.uvLockAspect ?? true),
                      })
                    }
                    title={t.pbrMaterials.uvLockAspect}
                    className={`min-h-[26px] px-2 rounded-lg border text-[10px] font-medium flex items-center gap-1 transition-colors ${
                      activeMaterial.uvLockAspect ?? true
                        ? 'bg-cyan-500/15 border-cyan-500/40 text-cyan-200'
                        : 'bg-[#0B0E17] border-white/[0.1] text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {(activeMaterial.uvLockAspect ?? true) ? (
                      <Link2 className="w-3 h-3 shrink-0" aria-hidden="true" />
                    ) : (
                      <Unlink2 className="w-3 h-3 shrink-0" aria-hidden="true" />
                    )}
                    <span>{t.pbrMaterials.uvLockAspect}</span>
                  </button>

                  <button
                    type="button"
                    data-testid="pbr-uv-reset"
                    onClick={() =>
                      applyMaterialPatch({
                        uvScale: { ...DEFAULT_UV_SCALE },
                        uvOffset: { x: 0, y: 0 },
                      })
                    }
                    title={t.pbrMaterials.uvReset}
                    className="min-h-[26px] px-2 rounded-lg bg-[#0B0E17] hover:bg-white/[0.06] border border-white/[0.1] text-[10px] font-medium text-slate-300 flex items-center gap-1 transition-colors"
                  >
                    <RotateCcw className="w-3 h-3 shrink-0" aria-hidden="true" />
                    <span>{t.pbrMaterials.uvReset}</span>
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                <TextureRepeatAxisControl
                  id="pbr-uv-scale-x"
                  sliderTestId="pbr-uv-slider-x"
                  inputTestId="pbr-uv-scale-x"
                  label={t.pbrMaterials.uvScaleX}
                  value={activeMaterial.uvScale?.x ?? 1}
                  onCommit={(nextVal) =>
                    applyMaterialPatch({
                      uvScale: computeLockedUvScale(
                        activeMaterial.uvScale,
                        'x',
                        nextVal,
                        activeMaterial.uvLockAspect ?? true,
                      ),
                    })
                  }
                />

                <TextureRepeatAxisControl
                  id="pbr-uv-scale-y"
                  sliderTestId="pbr-uv-slider-y"
                  inputTestId="pbr-uv-scale-y"
                  label={t.pbrMaterials.uvScaleY}
                  value={activeMaterial.uvScale?.y ?? 1}
                  onCommit={(nextVal) =>
                    applyMaterialPatch({
                      uvScale: computeLockedUvScale(
                        activeMaterial.uvScale,
                        'y',
                        nextVal,
                        activeMaterial.uvLockAspect ?? true,
                      ),
                    })
                  }
                />
              </div>

              <div className="grid grid-cols-2 gap-1.5 pt-0.5" dir="ltr">
                <label className="block space-y-1">
                  <span className="block text-[10px] text-slate-400">
                    {t.pbrMaterials.uvOffsetX}
                  </span>
                  <input
                    data-testid="pbr-uv-offset-x"
                    type="number"
                    min={-100}
                    max={100}
                    step={0.05}
                    value={Number((activeMaterial.uvOffset?.x ?? 0).toFixed(2))}
                    onChange={(e) => {
                      const v = parseFloat(e.target.value);
                      if (!Number.isNaN(v)) {
                        applyMaterialPatch({
                          uvOffset: {
                            x: v,
                            y: activeMaterial.uvOffset?.y ?? 0,
                          },
                        });
                      }
                    }}
                    className="w-full h-8 px-2 rounded-lg bg-[#0B0E17] border border-white/[0.08] text-xs font-mono tabular-nums text-slate-100 focus:outline-none focus:border-cyan-500"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="block text-[10px] text-slate-400">
                    {t.pbrMaterials.uvOffsetY}
                  </span>
                  <input
                    data-testid="pbr-uv-offset-y"
                    type="number"
                    min={-100}
                    max={100}
                    step={0.05}
                    value={Number((activeMaterial.uvOffset?.y ?? 0).toFixed(2))}
                    onChange={(e) => {
                      const v = parseFloat(e.target.value);
                      if (!Number.isNaN(v)) {
                        applyMaterialPatch({
                          uvOffset: {
                            x: activeMaterial.uvOffset?.x ?? 0,
                            y: v,
                          },
                        });
                      }
                    }}
                    className="w-full h-8 px-2 rounded-lg bg-[#0B0E17] border border-white/[0.08] text-xs font-mono tabular-nums text-slate-100 focus:outline-none focus:border-cyan-500"
                  />
                </label>
              </div>
            </div>

            {/* 9 Independent PBR Texture Maps */}
            <div className="pt-2 border-t border-white/[0.06] space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="block text-[11px] font-medium text-slate-300">
                  {t.pbrMaterials.mapsTitle}
                </span>
                <span
                  className="text-[10px] font-mono tabular-nums text-cyan-300/90"
                  dir="ltr"
                  data-testid="pbr-maps-tiling-summary"
                >
                  {formatRepeatDisplay(activeMaterial.uvScale?.x ?? 1)}×
                  {formatRepeatDisplay(activeMaterial.uvScale?.y ?? 1)}
                </span>
              </div>
              <div className="space-y-1.5">
                {ALL_PBR_TEXTURE_SLOTS.map((slot) => {
                  const texId = activeMaterial.textures?.[slot];
                  const texAsset = texId ? engine.textureRegistry.get(texId) : undefined;
                  return (
                    <PbrTextureSlotRow
                      key={slot}
                      slot={slot}
                      label={t.pbrMaterials.slots[slot]}
                      texAsset={texAsset ?? undefined}
                      uvRepeatLabel={
                        texAsset
                          ? `${formatRepeatDisplay(activeMaterial.uvScale?.x ?? 1)}×${formatRepeatDisplay(activeMaterial.uvScale?.y ?? 1)}`
                          : undefined
                      }
                      noMapLabel={t.pbrMaterials.noMap}
                      uploadLabel={t.pbrMaterials.upload}
                      replaceLabel={t.pbrMaterials.replace}
                      removeLabel={t.pbrMaterials.remove}
                      onSelectFile={(file) => void applyMaterialTexture(slot, file)}
                      onRemove={() => void applyMaterialTexture(slot, null)}
                    />
                  );
                })}
              </div>
            </div>

            {/* Material Validation Issues */}
            {materialDiagnostics && materialDiagnostics.issues.length > 0 && (
              <div
                className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-2.5 space-y-1.5"
                data-testid="pbr-material-validation"
              >
                <div className="flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" aria-hidden="true" />
                  <span className="text-[11px] font-semibold text-amber-200">
                    {t.pbrMaterials.validationTitle}
                  </span>
                </div>
                <ul className="space-y-1">
                  {materialDiagnostics.issues.map((issue, idx) => (
                    <li
                      key={`${issue.code}_${idx}`}
                      className={`text-[10px] leading-snug ${
                        issue.severity === 'error'
                          ? 'text-rose-300'
                          : issue.severity === 'warning'
                            ? 'text-amber-200'
                            : 'text-slate-300'
                      }`}
                    >
                      • {issue.message}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Collapsible Texture Debugger */}
            {materialDiagnostics && (
              <div
                className="rounded-xl bg-[#0B0E17] border border-white/[0.08] overflow-hidden"
                data-testid="pbr-texture-debugger"
              >
                <button
                  type="button"
                  data-testid="pbr-texture-debugger-toggle"
                  onClick={() => setDebuggerOpen((prev) => !prev)}
                  className="w-full px-2.5 py-2 flex items-center justify-between gap-2 text-start hover:bg-white/[0.04] transition-colors"
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <Bug className="w-3.5 h-3.5 text-cyan-400 shrink-0" aria-hidden="true" />
                    <span className="text-[11px] font-semibold text-slate-200 truncate">
                      {t.pbrMaterials.textureDebuggerTitle}
                    </span>
                  </div>
                  {debuggerOpen ? (
                    <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                  )}
                </button>

                {debuggerOpen && (
                  <div className="px-2 pb-2 border-t border-white/[0.06] overflow-x-auto" dir="ltr">
                    <table className="w-full text-[10px] font-mono text-left border-collapse mt-1.5">
                      <thead>
                        <tr className="text-slate-500 border-b border-white/[0.06]">
                          <th className="py-1 pr-2 font-medium">{t.pbrMaterials.debugColSlot}</th>
                          <th className="py-1 pr-2 font-medium">{t.pbrMaterials.debugColSource}</th>
                          <th className="py-1 pr-2 font-medium">{t.pbrMaterials.debugColStatus}</th>
                          <th className="py-1 pr-2 font-medium">{t.pbrMaterials.debugColDimensions}</th>
                          <th className="py-1 pr-2 font-medium">{t.pbrMaterials.debugColColorSpace}</th>
                          <th className="py-1 font-medium">{t.pbrMaterials.debugColWrap}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {materialDiagnostics.textureSlots.map((entry) => (
                          <tr
                            key={entry.slot}
                            data-testid={`pbr-debug-row-${entry.slot}`}
                            className="border-b border-white/[0.04] last:border-none text-slate-300"
                          >
                            <td className="py-1 pr-2 text-slate-200">{entry.slot}</td>
                            <td className="py-1 pr-2 text-slate-400">{entry.source}</td>
                            <td
                              className={`py-1 pr-2 ${
                                entry.loadStatus === 'loaded'
                                  ? 'text-emerald-400'
                                  : entry.loadStatus === 'missing'
                                    ? 'text-rose-400'
                                    : 'text-slate-500'
                              }`}
                            >
                              {entry.loadStatus === 'loaded'
                                ? t.pbrMaterials.debugStatusLoaded
                                : entry.loadStatus === 'missing'
                                  ? t.pbrMaterials.debugStatusMissing
                                  : t.pbrMaterials.debugStatusEmpty}
                            </td>
                            <td className="py-1 pr-2 tabular-nums">
                              {entry.width > 0 ? `${entry.width}×${entry.height}` : '—'}
                            </td>
                            <td className="py-1 pr-2 text-cyan-300">{entry.colorSpace}</td>
                            <td className="py-1 text-slate-400">{entry.wrapMode}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Light Section (All 4 Light Types) */}
        {selectedNode.light && (
          <div className="pt-3 border-t border-white/[0.08] space-y-3">
            <h3 className="text-xs font-semibold text-slate-200">{t.light}</h3>

            <div className="flex items-center justify-between gap-2">
              <label htmlFor="inspector-light-color" className="text-xs text-slate-400">
                {t.color}
              </label>
              <div className="flex items-center gap-2" dir="ltr">
                <input
                  id="inspector-light-color"
                  type="color"
                  value={selectedNode.light.color}
                  onChange={(e) => engine.updateLight(selectedNode.id, { color: e.target.value })}
                  className="w-8 h-8 rounded-md bg-transparent border border-white/15 cursor-pointer"
                />
                <span className="text-xs font-mono tabular-nums text-slate-300 uppercase w-16">
                  {selectedNode.light.color}
                </span>
              </div>
            </div>

            <RangeSliderRow
              id="inspector-light-intensity"
              label={t.intensity}
              value={selectedNode.light.intensity}
              min={0}
              max={40}
              step={0.5}
              decimals={1}
              onChange={(v) => engine.updateLight(selectedNode.id, { intensity: v })}
            />

            {(selectedNode.type === 'pointLight' || selectedNode.type === 'spotLight') && (
              <RangeSliderRow
                id="inspector-light-distance"
                label={t.distance}
                value={selectedNode.light.distance}
                min={2}
                max={45}
                step={1}
                decimals={0}
                onChange={(v) => engine.updateLight(selectedNode.id, { distance: v })}
              />
            )}

            {selectedNode.type === 'spotLight' && (
              <>
                <RangeSliderRow
                  id="inspector-light-angle"
                  label={t.lightAngle}
                  value={selectedNode.light.angle ?? 32}
                  min={5}
                  max={85}
                  step={1}
                  decimals={0}
                  suffix="°"
                  onChange={(v) => engine.updateLight(selectedNode.id, { angle: v })}
                />
                <RangeSliderRow
                  id="inspector-light-penumbra"
                  label={t.lightPenumbra}
                  value={selectedNode.light.penumbra ?? 0.45}
                  min={0}
                  max={1}
                  step={0.05}
                  onChange={(v) => engine.updateLight(selectedNode.id, { penumbra: v })}
                />
              </>
            )}

            {selectedNode.type === 'areaLight' && (
              <>
                <RangeSliderRow
                  id="inspector-light-width"
                  label={t.lightWidth}
                  value={selectedNode.light.width ?? 2.4}
                  min={0.3}
                  max={10}
                  step={0.1}
                  decimals={1}
                  onChange={(v) => engine.updateLight(selectedNode.id, { width: v })}
                />
                <RangeSliderRow
                  id="inspector-light-height"
                  label={t.lightHeight}
                  value={selectedNode.light.height ?? 1.6}
                  min={0.3}
                  max={10}
                  step={0.1}
                  decimals={1}
                  onChange={(v) => engine.updateLight(selectedNode.id, { height: v })}
                />
              </>
            )}

            <label className="flex items-center justify-between gap-2 min-h-[36px] cursor-pointer">
              <span className="text-xs text-slate-300">{t.castShadow}</span>
              <input
                type="checkbox"
                checked={selectedNode.light.castShadow ?? true}
                onChange={(e) =>
                  engine.updateLight(selectedNode.id, { castShadow: e.target.checked })
                }
                className="w-4 h-4 accent-cyan-400 rounded"
              />
            </label>
          </div>
        )}

        {/* Camera Node Section */}
        {selectedNode.camera && (
          <div className="pt-3 border-t border-white/[0.08] space-y-3">
            <h3 className="text-xs font-semibold text-slate-200">{t.cameraNodeTitle}</h3>

            <div>
              <div className="flex items-center justify-between text-xs mb-1.5">
                <label htmlFor="inspector-cam-fov" className="text-slate-400">
                  {t.cameraFov}
                </label>
                <span className="font-mono tabular-nums text-cyan-300" dir="ltr">
                  {selectedNode.camera.fov}°
                </span>
              </div>
              <input
                id="inspector-cam-fov"
                type="range"
                min={20}
                max={110}
                step={1}
                value={selectedNode.camera.fov}
                onChange={(e) =>
                  engine.updateCameraNode(selectedNode.id, { fov: parseFloat(e.target.value) })
                }
                className="w-full dx-range"
              />
            </div>

            <div className="grid grid-cols-2 gap-2" dir="ltr">
              <label className="block space-y-1">
                <span className="block text-[11px] text-slate-400">{t.cameraNear}</span>
                <input
                  type="number"
                  step={0.05}
                  min={0.01}
                  max={10}
                  value={selectedNode.camera.near}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    if (!Number.isNaN(v) && v > 0) {
                      engine.updateCameraNode(selectedNode.id, { near: v });
                    }
                  }}
                  className="w-full h-8 px-2 rounded-lg bg-[#0B0E17] border border-white/[0.08] text-xs font-mono tabular-nums text-slate-100 focus:outline-none focus:border-cyan-500"
                />
              </label>

              <label className="block space-y-1">
                <span className="block text-[11px] text-slate-400">{t.cameraFar}</span>
                <input
                  type="number"
                  step={10}
                  min={10}
                  max={1000}
                  value={selectedNode.camera.far}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    if (!Number.isNaN(v) && v >= 10) {
                      engine.updateCameraNode(selectedNode.id, { far: v });
                    }
                  }}
                  className="w-full h-8 px-2 rounded-lg bg-[#0B0E17] border border-white/[0.08] text-xs font-mono tabular-nums text-slate-100 focus:outline-none focus:border-cyan-500"
                />
              </label>
            </div>

            <button
              type="button"
              onClick={() => engine.alignViewToCameraNode(selectedNode.id)}
              className="w-full min-h-[38px] px-3 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/35 text-xs font-medium text-cyan-200 flex items-center justify-center gap-2 transition-colors"
            >
              <Video className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{t.alignViewToCamera}</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function RangeSliderRow({
  id,
  testId,
  label,
  value,
  min,
  max,
  step,
  decimals = 2,
  suffix = '',
  onChange,
}: {
  id: string;
  testId?: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  decimals?: number;
  suffix?: string;
  onChange: (value: number) => void;
}) {
  return (
    <div>
      <div className="flex items-center justify-between text-xs mb-1.5">
        <label htmlFor={id} className="text-slate-400">
          {label}
        </label>
        <span className="font-mono tabular-nums text-slate-300" dir="ltr">
          {value.toFixed(decimals)}
          {suffix}
        </span>
      </div>
      <input
        id={id}
        data-testid={testId}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="w-full dx-range"
      />
    </div>
  );
}

interface Vec3InputRowProps {
  label: string;
  value: Vec3;
  step: number;
  disabled: boolean;
  onChange: (axis: keyof Vec3, raw: string) => void;
}

function Vec3InputRow({ label, value, step, disabled, onChange }: Vec3InputRowProps) {
  const axes: Array<{ key: keyof Vec3; tag: string; accent: string }> = [
    { key: 'x', tag: 'X', accent: 'text-rose-400' },
    { key: 'y', tag: 'Y', accent: 'text-emerald-400' },
    { key: 'z', tag: 'Z', accent: 'text-sky-400' },
  ];

  return (
    <div className="space-y-1.5">
      <span className="block text-[11px] font-medium text-slate-400">{label}</span>
      <div className="grid grid-cols-3 gap-1.5" dir="ltr">
        {axes.map((axis) => (
          <label
            key={axis.key}
            className="flex items-center gap-1 px-2 h-8 rounded-lg bg-[#0B0E17] border border-white/[0.08] focus-within:border-cyan-500/60"
          >
            <span className={`text-[10px] font-bold ${axis.accent}`}>{axis.tag}</span>
            <input
              type="number"
              step={step}
              disabled={disabled}
              aria-label={`${label} ${axis.tag}`}
              value={Number(value[axis.key].toFixed(2))}
              onChange={(e) => onChange(axis.key, e.target.value)}
              className="w-full bg-transparent text-xs font-mono tabular-nums text-slate-100 focus:outline-none disabled:opacity-45"
            />
          </label>
        ))}
      </div>
    </div>
  );
}

function TextureRepeatAxisControl({
  id,
  sliderTestId,
  inputTestId,
  label,
  value,
  onCommit,
}: {
  id: string;
  sliderTestId: string;
  inputTestId: string;
  label: string;
  value: number;
  onCommit: (nextValue: number) => void;
}) {
  const [draft, setDraft] = useState<string>(() => formatRepeatDisplay(value));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) {
      setDraft(formatRepeatDisplay(value));
    }
  }, [value, focused]);

  const sliderValue = clampRepeatSlider(value);

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id} className="text-[11px] text-slate-400 truncate">
          {label}
        </label>
        <div className="flex items-center gap-1 shrink-0" dir="ltr">
          <input
            id={id}
            data-testid={inputTestId}
            type="number"
            min={0.01}
            step="any"
            value={focused ? draft : formatRepeatDisplay(value)}
            onFocus={(e) => {
              setFocused(true);
              setDraft(formatRepeatDisplay(value));
              e.currentTarget.select();
            }}
            onChange={(e) => {
              const raw = e.target.value;
              setDraft(raw);
              const parsed = parseFloat(raw);
              if (Number.isFinite(parsed) && parsed >= 0.01) {
                onCommit(sanitizeRepeatValue(parsed, value));
              }
            }}
            onBlur={() => {
              setFocused(false);
              const parsed = parseFloat(draft);
              if (Number.isFinite(parsed) && parsed >= 0.01) {
                const clean = sanitizeRepeatValue(parsed, value);
                onCommit(clean);
                setDraft(formatRepeatDisplay(clean));
              } else {
                setDraft(formatRepeatDisplay(value));
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.currentTarget.blur();
              }
            }}
            className="w-20 h-7 px-2 rounded-lg bg-[#0B0E17] border border-white/[0.1] hover:border-white/20 text-xs font-mono tabular-nums text-slate-100 text-right focus:outline-none focus:border-cyan-400"
          />
          <span className="text-[10px] font-mono text-slate-500">×</span>
        </div>
      </div>

      <input
        data-testid={sliderTestId}
        type="range"
        min={SLIDER_REPEAT_MIN}
        max={SLIDER_REPEAT_MAX}
        step={0.1}
        value={sliderValue}
        onChange={(e) => {
          const v = parseFloat(e.target.value);
          if (Number.isFinite(v)) {
            onCommit(v);
          }
        }}
        className="w-full dx-range"
        aria-label={label}
      />
    </div>
  );
}

function PbrTextureSlotRow({
  slot,
  label,
  texAsset,
  uvRepeatLabel,
  noMapLabel,
  uploadLabel,
  replaceLabel,
  removeLabel,
  onSelectFile,
  onRemove,
}: {
  slot: PbrTextureSlotKey;
  label: string;
  texAsset?: { id: string; name: string; width: number; height: number; dataUrl: string };
  uvRepeatLabel?: string;
  noMapLabel: string;
  uploadLabel: string;
  replaceLabel: string;
  removeLabel: string;
  onSelectFile: (file: File) => void;
  onRemove: () => void;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);

  return (
    <div
      className="flex items-center gap-2 p-1.5 rounded-xl bg-[#0B0E17] border border-white/[0.07]"
      data-testid={`pbr-slot-${slot}`}
    >
      <div className="w-10 h-10 rounded-lg bg-[#141926] border border-white/[0.08] overflow-hidden shrink-0 flex items-center justify-center">
        {texAsset ? (
          <img
            src={texAsset.dataUrl}
            alt={label}
            className="w-full h-full object-cover"
            data-testid={`pbr-thumb-${slot}`}
          />
        ) : (
          <ImagePlus className="w-4 h-4 text-slate-600" aria-hidden="true" />
        )}
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 min-w-0">
          <p className="text-[11px] font-medium text-slate-200 truncate" dir="ltr">
            {label}
          </p>
          {uvRepeatLabel && (
            <span
              className="text-[9px] font-mono tabular-nums px-1 py-0.5 rounded bg-cyan-500/10 border border-cyan-500/25 text-cyan-300 shrink-0"
              dir="ltr"
              data-testid={`pbr-slot-tiling-${slot}`}
            >
              {uvRepeatLabel}
            </span>
          )}
        </div>
        <p className="text-[10px] text-slate-500 truncate font-mono" dir="ltr">
          {texAsset ? `${texAsset.name} (${texAsset.width}×${texAsset.height})` : noMapLabel}
        </p>
      </div>

      <input
        ref={inputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/*"
        aria-label={`${uploadLabel} ${label}`}
        data-testid={`pbr-upload-input-${slot}`}
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) {
            onSelectFile(file);
          }
          e.target.value = '';
        }}
      />

      <div className="flex items-center gap-1 shrink-0">
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          data-testid={`pbr-upload-btn-${slot}`}
          aria-label={texAsset ? `${replaceLabel} ${label}` : `${uploadLabel} ${label}`}
          title={texAsset ? replaceLabel : uploadLabel}
          className="min-h-[28px] px-2 rounded-lg bg-violet-600/20 hover:bg-violet-600/35 border border-violet-500/35 text-[10px] font-medium text-violet-200 flex items-center gap-1 transition-colors"
        >
          <Upload className="w-3 h-3" aria-hidden="true" />
          <span>{texAsset ? replaceLabel : uploadLabel}</span>
        </button>

        {texAsset && (
          <button
            type="button"
            onClick={onRemove}
            data-testid={`pbr-remove-${slot}`}
            aria-label={`${removeLabel} ${label}`}
            title={removeLabel}
            className="min-h-[28px] min-w-[28px] rounded-lg bg-red-500/10 hover:bg-red-500/20 border border-red-500/25 text-red-300 flex items-center justify-center transition-colors"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        )}
      </div>
    </div>
  );
}
