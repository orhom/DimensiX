import { useEffect, useRef, useState } from 'react';
import {
  Cloud,
  CloudFog,
  Eye,
  Moon,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  Sun,
  Upload,
} from 'lucide-react';
import {
  ALL_SKY_PRESETS,
  normalizeBackgroundHex,
  SKY_PRESET_DEFAULTS,
  type SkyPresetId,
} from '../../core/world/WorldSettings';
import { useEditor } from '../context/EditorContext';

function rgbTupleToCss([r, g, b]: [number, number, number]): string {
  const to255 = (v: number) => Math.max(0, Math.min(255, Math.round(Math.pow(Math.max(0, v), 1 / 2.2) * 255)));
  return `rgb(${to255(r)}, ${to255(g)}, ${to255(b)})`;
}

function formatHours(hours: number): string {
  const normalized = ((hours % 24) + 24) % 24;
  const hh = Math.floor(normalized);
  const mm = Math.floor((normalized - hh) * 60);
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function WorldPanel() {
  const { engine, worldSettings, settings, t } = useEditor();
  const wp = t.worldPanel;
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [hexDraft, setHexDraft] = useState(worldSettings.backgroundColor);

  useEffect(() => {
    setHexDraft(worldSettings.backgroundColor);
  }, [worldSettings.backgroundColor]);

  const commitHexDraft = (raw: string) => {
    const cleaned = raw.trim();
    const withHash = cleaned.startsWith('#') ? cleaned : `#${cleaned}`;
    if (/^#[0-9A-Fa-f]{6}$/.test(withHash) || /^#[0-9A-Fa-f]{3}$/.test(withHash)) {
      const normalized = normalizeBackgroundHex(withHash, worldSettings.backgroundColor);
      setHexDraft(normalized);
      engine.updateWorldSettings({ backgroundColor: normalized });
    } else {
      setHexDraft(worldSettings.backgroundColor);
    }
  };

  const handleFileSelected = async (file: File) => {
    setUploadError(null);
    setUploading(true);
    try {
      await engine.uploadWorldEnvironmentFile(file);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Failed to load environment file.');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="flex flex-col h-full min-h-0" data-testid="dimensix-world-panel">
      {/* Header */}
      <div className="px-3 py-2.5 border-b border-white/[0.08] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Sparkles className="w-3.5 h-3.5 text-cyan-400 shrink-0" aria-hidden="true" />
          <h2 className="text-xs font-semibold text-slate-200 truncate">{wp.title}</h2>
        </div>
        <span
          className="text-[10px] font-mono tabular-nums px-2 py-0.5 rounded-md bg-cyan-500/10 border border-cyan-500/25 text-cyan-300 shrink-0"
          dir="ltr"
        >
          {formatHours(worldSettings.timeOfDay)}
        </span>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto dx-scroll p-3 space-y-4">
        {/* Background Settings & Independent Environment Lighting */}
        <section
          className="p-2.5 rounded-xl bg-[#0B0E17] border border-white/[0.08] space-y-2.5"
          data-testid="world-sky-controls"
        >
          <div className="flex items-center gap-1.5" data-testid="world-background-settings">
            <Eye className="w-3.5 h-3.5 text-cyan-400 shrink-0" aria-hidden="true" />
            <h3 className="text-[11px] font-semibold text-slate-200">{wp.backgroundSettingsTitle}</h3>
          </div>

          <WorldToggle
            id="world-sky-visible"
            testId="world-sky-visible"
            label={wp.skyVisibleLabel}
            checked={worldSettings.skyVisible}
            onChange={(checked) => engine.updateWorldSettings({ skyVisible: checked })}
          />

          <div className="space-y-1">
            <span className="block text-[10px] text-slate-400">{wp.backgroundTypeLabel}</span>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                data-testid="world-bg-type-sky"
                aria-pressed={worldSettings.backgroundType === 'sky'}
                onClick={() => engine.updateWorldSettings({ backgroundType: 'sky', skyVisible: true })}
                className={`min-h-[28px] px-2 rounded-lg border text-[11px] font-medium transition-colors ${
                  worldSettings.backgroundType === 'sky'
                    ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-200'
                    : 'bg-[#141926] border-white/[0.08] text-slate-300 hover:border-white/25'
                }`}
              >
                {wp.bgTypeSky}
              </button>
              <button
                type="button"
                data-testid="world-bg-type-solid"
                aria-pressed={worldSettings.backgroundType === 'solid'}
                onClick={() => engine.updateWorldSettings({ backgroundType: 'solid' })}
                className={`min-h-[28px] px-2 rounded-lg border text-[11px] font-medium transition-colors ${
                  worldSettings.backgroundType === 'solid'
                    ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-200'
                    : 'bg-[#141926] border-white/[0.08] text-slate-300 hover:border-white/25'
                }`}
              >
                {wp.bgTypeSolid}
              </button>
            </div>
          </div>

          <div className="pt-1.5 border-t border-white/[0.06] space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="world-bg-color" className="text-[11px] text-slate-400 truncate">
                {wp.solidBgColorLabel}
              </label>
              <div className="flex items-center gap-1.5 shrink-0" dir="ltr">
                <input
                  id="world-bg-color"
                  data-testid="world-bg-color"
                  type="color"
                  value={worldSettings.backgroundColor}
                  onChange={(e) => {
                    const normalized = normalizeBackgroundHex(e.target.value, '#808080');
                    setHexDraft(normalized);
                    engine.updateWorldSettings({ backgroundColor: normalized });
                  }}
                  className="w-7 h-7 rounded-md bg-transparent border border-white/15 cursor-pointer"
                />
                <input
                  type="text"
                  data-testid="world-bg-hex-input"
                  aria-label={wp.bgHexLabel}
                  value={hexDraft}
                  maxLength={7}
                  onChange={(e) => {
                    const raw = e.target.value;
                    setHexDraft(raw);
                    const candidate = raw.trim().startsWith('#') ? raw.trim() : `#${raw.trim()}`;
                    if (/^#[0-9A-Fa-f]{6}$/.test(candidate)) {
                      engine.updateWorldSettings({ backgroundColor: candidate.toUpperCase() });
                    }
                  }}
                  onBlur={() => commitHexDraft(hexDraft)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      commitHexDraft(hexDraft);
                      e.currentTarget.blur();
                    }
                  }}
                  className="w-20 h-7 px-1.5 rounded-md bg-[#141926] border border-white/[0.12] text-[11px] font-mono uppercase text-slate-100 focus:outline-none focus:border-cyan-400"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5" dir="ltr">
              <button
                type="button"
                data-testid="world-bg-gray"
                onClick={() => engine.updateWorldSettings({ backgroundColor: '#808080' })}
                className={`px-2 h-6 rounded-md border text-[10px] font-medium transition-colors ${
                  worldSettings.backgroundColor.toUpperCase() === '#808080'
                    ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-200'
                    : 'bg-[#141926] border-white/[0.1] text-slate-300 hover:border-white/25'
                }`}
              >
                {wp.bgPresetGray}
              </button>
              <button
                type="button"
                data-testid="world-bg-studio"
                onClick={() => engine.updateWorldSettings({ backgroundColor: '#0B0E17' })}
                className={`px-2 h-6 rounded-md border text-[10px] font-medium transition-colors ${
                  worldSettings.backgroundColor.toUpperCase() === '#0B0E17'
                    ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-200'
                    : 'bg-[#141926] border-white/[0.1] text-slate-300 hover:border-white/25'
                }`}
              >
                {wp.bgPresetStudio}
              </button>
              <button
                type="button"
                data-testid="world-bg-black"
                onClick={() => engine.updateWorldSettings({ backgroundColor: '#000000' })}
                className={`px-2 h-6 rounded-md border text-[10px] font-medium transition-colors ${
                  worldSettings.backgroundColor.toUpperCase() === '#000000'
                    ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-200'
                    : 'bg-[#141926] border-white/[0.1] text-slate-300 hover:border-white/25'
                }`}
              >
                {wp.bgPresetBlack}
              </button>
            </div>

            <WorldSlider
              id="world-bg-brightness"
              testId="world-bg-brightness"
              label={wp.bgBrightness}
              value={worldSettings.backgroundBrightness}
              min={0}
              max={4}
              step={0.05}
              onChange={(v) => engine.updateWorldSettings({ backgroundBrightness: v })}
            />

            <WorldSlider
              id="world-bg-exposure"
              testId="world-bg-exposure"
              label={wp.bgExposure}
              value={worldSettings.backgroundExposure}
              min={0.1}
              max={4}
              step={0.05}
              onChange={(v) => engine.updateWorldSettings({ backgroundExposure: v })}
            />
          </div>

          <div className="pt-1 border-t border-white/[0.06]">
            <WorldToggle
              id="world-env-lighting"
              testId="world-env-lighting"
              label={wp.envLightingLabel}
              checked={worldSettings.environmentLightingEnabled}
              onChange={(checked) =>
                engine.updateWorldSettings({ environmentLightingEnabled: checked })
              }
            />
          </div>
        </section>

        {/* 9 Sky Presets */}
        <section className="space-y-2">
          <h3 className="text-[11px] font-semibold text-slate-300">{wp.skyPresetsTitle}</h3>
          <div className="grid grid-cols-3 gap-1.5">
            {ALL_SKY_PRESETS.map((presetId: SkyPresetId) => {
              const cfg = SKY_PRESET_DEFAULTS[presetId];
              const active =
                worldSettings.environmentMode === 'sky' && worldSettings.skyPreset === presetId;
              const label = wp.presets[presetId];
              const topCss = rgbTupleToCss(cfg.zenithTint);
              const bottomCss = rgbTupleToCss(cfg.horizonTint);

              return (
                <button
                  key={presetId}
                  type="button"
                  onClick={() => engine.applySkyPreset(presetId)}
                  data-testid={`world-preset-${presetId}`}
                  aria-pressed={active}
                  className={`p-1.5 rounded-xl border text-start transition-colors flex flex-col gap-1.5 ${
                    active
                      ? 'bg-cyan-500/15 border-cyan-400 text-white'
                      : 'bg-[#0B0E17] border-white/[0.08] text-slate-300 hover:border-white/20'
                  }`}
                >
                  <div
                    className="w-full h-5 rounded-md border border-white/10"
                    style={{
                      background: `linear-gradient(180deg, ${topCss} 0%, ${bottomCss} 100%)`,
                    }}
                  />
                  <span className="text-[10px] font-medium leading-tight truncate w-full">
                    {label}
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        {/* Custom HDR / EXR / LDR Environment Map */}
        <section className="pt-3 border-t border-white/[0.08] space-y-2.5">
          <h3 className="text-[11px] font-semibold text-slate-300">{wp.customHdriTitle}</h3>

          <input
            ref={fileInputRef}
            type="file"
            accept=".hdr,.exr,.png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp"
            className="hidden"
            data-testid="world-hdri-input"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) {
                void handleFileSelected(file);
              }
              e.target.value = '';
            }}
          />

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              data-testid="world-hdri-upload-btn"
              className="flex-1 min-h-[34px] px-2.5 rounded-xl bg-violet-600/20 hover:bg-violet-600/35 border border-violet-500/35 text-[11px] font-medium text-violet-100 flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50"
            >
              <Upload className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="truncate">{wp.uploadEnvFile}</span>
            </button>

            {worldSettings.environmentMode === 'hdri' && (
              <button
                type="button"
                onClick={() => engine.clearUploadedEnvironment()}
                data-testid="world-hdri-clear-btn"
                title={wp.clearEnvFile}
                aria-label={wp.clearEnvFile}
                className="min-h-[34px] px-2.5 rounded-xl bg-[#0B0E17] hover:bg-white/[0.06] border border-white/[0.1] text-[11px] text-slate-300 flex items-center gap-1"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          {worldSettings.environmentMode === 'hdri' && worldSettings.uploadedHdriName && (
            <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#0B0E17] border border-white/[0.08]">
              <span className="text-[11px] text-slate-200 truncate font-mono" dir="ltr">
                {worldSettings.uploadedHdriName}
              </span>
              <span
                className={`text-[10px] font-semibold px-1.5 py-0.5 rounded shrink-0 ${
                  worldSettings.uploadedHdriIsHdr
                    ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                    : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                }`}
              >
                {worldSettings.uploadedHdriIsHdr ? wp.badgeHdr : wp.badgeLdr}
              </span>
            </div>
          )}

          {uploadError && (
            <p className="text-[11px] text-rose-400 bg-rose-500/10 border border-rose-500/25 rounded-lg px-2.5 py-1.5">
              {uploadError}
            </p>
          )}

          <WorldSlider
            id="world-hdri-rotation"
            label={wp.hdriRotation}
            value={worldSettings.hdriRotation}
            min={0}
            max={360}
            step={1}
            decimals={0}
            suffix="°"
            onChange={(v) => engine.updateWorldSettings({ hdriRotation: v })}
          />

          <WorldSlider
            id="world-env-intensity"
            label={wp.envIntensity}
            value={worldSettings.environmentIntensity}
            min={0}
            max={4}
            step={0.05}
            onChange={(v) => engine.updateWorldSettings({ environmentIntensity: v })}
          />

          <WorldSlider
            id="world-exposure"
            label={wp.worldExposure}
            value={worldSettings.worldExposure}
            min={0.4}
            max={2.4}
            step={0.05}
            onChange={(v) => engine.updateWorldSettings({ worldExposure: v })}
          />
        </section>

        {/* Dynamic Day & Night Cycle */}
        <section className="pt-3 border-t border-white/[0.08] space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              {worldSettings.timeOfDay >= 6 && worldSettings.timeOfDay <= 18.5 ? (
                <Sun className="w-3.5 h-3.5 text-amber-400 shrink-0" aria-hidden="true" />
              ) : (
                <Moon className="w-3.5 h-3.5 text-sky-300 shrink-0" aria-hidden="true" />
              )}
              <h3 className="text-[11px] font-semibold text-slate-300 truncate">
                {wp.dayNightTitle}
              </h3>
            </div>

            <button
              type="button"
              onClick={() =>
                engine.updateWorldSettings({
                  dayNightEnabled: true,
                  autoCycle: !worldSettings.autoCycle,
                })
              }
              data-testid="world-autocycle-toggle"
              className={`min-h-[28px] px-2 rounded-lg text-[10px] font-medium flex items-center gap-1 border transition-colors ${
                worldSettings.autoCycle
                  ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-200'
                  : 'bg-[#0B0E17] border-white/[0.1] text-slate-300 hover:text-white'
              }`}
            >
              {worldSettings.autoCycle ? (
                <Pause className="w-3 h-3" aria-hidden="true" />
              ) : (
                <Play className="w-3 h-3" aria-hidden="true" />
              )}
              <span>{worldSettings.autoCycle ? wp.pause : wp.play}</span>
            </button>
          </div>

          <WorldToggle
            id="world-daynight-enable"
            label={wp.dayNightEnable}
            checked={worldSettings.dayNightEnabled}
            onChange={(checked) => engine.updateWorldSettings({ dayNightEnabled: checked })}
          />

          <WorldSlider
            id="world-time-of-day"
            testId="world-time-of-day"
            label={wp.timeOfDay}
            value={worldSettings.timeOfDay}
            displayOverride={formatHours(worldSettings.timeOfDay)}
            min={0}
            max={23.95}
            step={0.05}
            onChange={(v) => engine.updateWorldSettings({ dayNightEnabled: true, timeOfDay: v })}
          />

          <WorldSlider
            id="world-day-of-year"
            label={wp.dayOfYear}
            value={worldSettings.dayOfYear}
            min={1}
            max={365}
            step={1}
            decimals={0}
            suffix={settings.language === 'ar' ? ' ي' : 'd'}
            onChange={(v) => engine.updateWorldSettings({ dayOfYear: v })}
          />

          <WorldSlider
            id="world-cycle-speed"
            label={wp.cycleSpeed}
            value={worldSettings.cycleSpeed}
            min={0.1}
            max={5}
            step={0.1}
            decimals={1}
            suffix="×"
            onChange={(v) => engine.updateWorldSettings({ cycleSpeed: v })}
          />

          <WorldSlider
            id="world-sun-intensity"
            label={wp.sunIntensity}
            value={worldSettings.sunIntensityMultiplier}
            min={0}
            max={3}
            step={0.05}
            onChange={(v) => engine.updateWorldSettings({ sunIntensityMultiplier: v })}
          />

          <WorldSlider
            id="world-moon-intensity"
            label={wp.moonIntensity}
            value={worldSettings.moonIntensityMultiplier}
            min={0}
            max={3}
            step={0.05}
            onChange={(v) => engine.updateWorldSettings({ moonIntensityMultiplier: v })}
          />

          <WorldSlider
            id="world-star-density"
            label={wp.starDensity}
            value={worldSettings.starDensity}
            min={0}
            max={1}
            step={0.02}
            onChange={(v) => engine.updateWorldSettings({ starDensity: v })}
          />
        </section>

        {/* Procedural Clouds */}
        <section className="pt-3 border-t border-white/[0.08] space-y-2.5">
          <div className="flex items-center gap-1.5">
            <Cloud className="w-3.5 h-3.5 text-slate-300 shrink-0" aria-hidden="true" />
            <h3 className="text-[11px] font-semibold text-slate-300">{wp.cloudsTitle}</h3>
          </div>

          <WorldToggle
            id="world-clouds-enable"
            testId="world-clouds-enable"
            label={wp.cloudsEnable}
            checked={worldSettings.cloudsEnabled}
            onChange={(checked) => engine.updateWorldSettings({ cloudsEnabled: checked })}
          />

          {worldSettings.cloudsEnabled && (
            <>
              <WorldSlider
                id="world-cloud-density"
                label={wp.cloudDensity}
                value={worldSettings.cloudDensity}
                min={0}
                max={1}
                step={0.02}
                onChange={(v) => engine.updateWorldSettings({ cloudDensity: v })}
              />
              <WorldSlider
                id="world-cloud-coverage"
                label={wp.cloudCoverage}
                value={worldSettings.cloudCoverage}
                min={0}
                max={1}
                step={0.02}
                onChange={(v) => engine.updateWorldSettings({ cloudCoverage: v })}
              />
              <WorldSlider
                id="world-cloud-speed"
                label={wp.cloudSpeed}
                value={worldSettings.cloudSpeed}
                min={0}
                max={3}
                step={0.05}
                onChange={(v) => engine.updateWorldSettings({ cloudSpeed: v })}
              />
              <WorldSlider
                id="world-cloud-altitude"
                label={wp.cloudAltitude}
                value={worldSettings.cloudAltitude}
                min={0.1}
                max={1}
                step={0.02}
                onChange={(v) => engine.updateWorldSettings({ cloudAltitude: v })}
              />
              <WorldColorRow
                id="world-cloud-color"
                label={wp.cloudColor}
                value={worldSettings.cloudColor}
                onChange={(c) => engine.updateWorldSettings({ cloudColor: c })}
              />
            </>
          )}
        </section>

        {/* Depth & Height Fog */}
        <section className="pt-3 border-t border-white/[0.08] space-y-2.5">
          <div className="flex items-center gap-1.5">
            <CloudFog className="w-3.5 h-3.5 text-violet-300 shrink-0" aria-hidden="true" />
            <h3 className="text-[11px] font-semibold text-slate-300">{wp.fogTitle}</h3>
          </div>

          <WorldToggle
            id="world-fog-enable"
            testId="world-fog-enable"
            label={wp.fogEnable}
            checked={worldSettings.fogEnabled}
            onChange={(checked) => engine.updateWorldSettings({ fogEnabled: checked })}
          />

          {worldSettings.fogEnabled && (
            <>
              <WorldSlider
                id="world-fog-density"
                label={wp.fogDensity}
                value={worldSettings.fogDensity}
                min={0}
                max={0.15}
                step={0.002}
                decimals={3}
                onChange={(v) => engine.updateWorldSettings({ fogDensity: v })}
              />
              <WorldColorRow
                id="world-fog-color"
                label={wp.fogColor}
                value={worldSettings.fogColor}
                onChange={(c) => engine.updateWorldSettings({ fogColor: c })}
              />
              <WorldSlider
                id="world-fog-start"
                label={wp.fogStart}
                value={worldSettings.fogStart}
                min={0}
                max={100}
                step={1}
                decimals={0}
                suffix="m"
                onChange={(v) => engine.updateWorldSettings({ fogStart: v })}
              />
              <WorldSlider
                id="world-fog-end"
                label={wp.fogEnd}
                value={worldSettings.fogEnd}
                min={5}
                max={250}
                step={1}
                decimals={0}
                suffix="m"
                onChange={(v) => engine.updateWorldSettings({ fogEnd: v })}
              />
              <WorldSlider
                id="world-height-fog"
                label={wp.heightFog}
                value={worldSettings.heightFog}
                min={0}
                max={1}
                step={0.02}
                onChange={(v) => engine.updateWorldSettings({ heightFog: v })}
              />
            </>
          )}
        </section>
      </div>
    </div>
  );
}

function WorldSlider({
  id,
  testId,
  label,
  value,
  displayOverride,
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
  displayOverride?: string;
  min: number;
  max: number;
  step: number;
  decimals?: number;
  suffix?: string;
  onChange: (value: number) => void;
}) {
  return (
    <div>
      <div className="flex items-center justify-between text-xs mb-1">
        <label htmlFor={id} className="text-[11px] text-slate-400">
          {label}
        </label>
        <span className="text-[11px] font-mono tabular-nums text-slate-200" dir="ltr">
          {displayOverride ?? `${value.toFixed(decimals)}${suffix}`}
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

function WorldToggle({
  id,
  testId,
  label,
  checked,
  onChange,
}: {
  id: string;
  testId?: string;
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label
      htmlFor={id}
      className="flex items-center justify-between gap-2 min-h-[30px] cursor-pointer"
    >
      <span className="text-xs text-slate-200">{label}</span>
      <input
        id={id}
        data-testid={testId}
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="w-4 h-4 accent-cyan-400 rounded"
      />
    </label>
  );
}

function WorldColorRow({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-2">
      <label htmlFor={id} className="text-[11px] text-slate-400">
        {label}
      </label>
      <div className="flex items-center gap-2" dir="ltr">
        <input
          id={id}
          type="color"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="w-7 h-7 rounded-md bg-transparent border border-white/15 cursor-pointer"
        />
        <span className="text-[11px] font-mono tabular-nums text-slate-300 uppercase w-16">
          {value}
        </span>
      </div>
    </div>
  );
}
