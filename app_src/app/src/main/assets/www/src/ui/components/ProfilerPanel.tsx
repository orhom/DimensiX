import { Activity, X } from 'lucide-react';
import { PATH_TRACING_DESCRIPTOR } from '../../core/rendering/PathTracingViewportEngine';
import { useEditor } from '../context/EditorContext';

interface ProfilerPanelProps {
  open: boolean;
  onClose: () => void;
}

export function ProfilerPanel({ open, onClose }: ProfilerPanelProps) {
  const { performanceMetrics, t } = useEditor();

  if (!open) return null;

  const isPathTracing = performanceMetrics.activeEngineId === PATH_TRACING_DESCRIPTOR.id;
  const engineLabel = isPathTracing ? t.enginePathTracing : t.engineRealtime;
  const assetMemMb = (performanceMetrics.gpuEstimatedBytes / (1024 * 1024)).toFixed(2);
  const ramLabel =
    performanceMetrics.ramUsedMb !== null
      ? `${performanceMetrics.ramUsedMb.toFixed(1)} MB`
      : t.profiler.unsupported;

  const lodText = isPathTracing
    ? `${performanceMetrics.activeLodLabel} · ${performanceMetrics.ptSamples}/${performanceMetrics.ptTargetSamples}`
    : performanceMetrics.activeLodLabel;

  return (
    <section
      aria-label={t.profiler.title}
      data-testid="dimensix-profiler-panel"
      className="w-64 sm:w-72 rounded-2xl bg-[#10141F]/95 border border-white/[0.12] shadow-2xl overflow-hidden text-xs"
    >
      <div className="px-3 py-2 border-b border-white/[0.08] flex items-center justify-between gap-2 bg-[#0D101A]">
        <div className="flex items-center gap-1.5 min-w-0">
          <Activity className="w-3.5 h-3.5 text-cyan-400 shrink-0" aria-hidden="true" />
          <h2 className="text-[11px] font-semibold text-slate-100 truncate">{t.profiler.title}</h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={t.close}
          className="min-h-[26px] min-w-[26px] rounded-lg flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/[0.06] shrink-0"
        >
          <X className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      </div>

      <div className="p-2.5 space-y-2">
        {/* Highlight Row: FPS & Frame Time */}
        <div className="grid grid-cols-2 gap-1.5" dir="ltr">
          <div className="rounded-xl bg-[#0B0E17] border border-white/[0.06] px-2.5 py-1.5">
            <span className="block text-[10px] text-slate-400">{t.profiler.fps}</span>
            <span
              className="font-mono tabular-nums text-sm font-semibold text-emerald-300"
              data-testid="profiler-fps"
            >
              {performanceMetrics.fps.toFixed(1)}
            </span>
          </div>
          <div className="rounded-xl bg-[#0B0E17] border border-white/[0.06] px-2.5 py-1.5">
            <span className="block text-[10px] text-slate-400">{t.profiler.frameTime}</span>
            <span
              className="font-mono tabular-nums text-sm font-semibold text-cyan-300"
              data-testid="profiler-frame-time"
            >
              {performanceMetrics.frameTimeMs.toFixed(1)} ms
            </span>
          </div>
        </div>

        {/* Detailed Live Measurements */}
        <div className="rounded-xl bg-[#0B0E17] border border-white/[0.06] px-2.5 py-1.5 divide-y divide-white/[0.05]">
          <MetricRow label={t.profiler.engine} value={engineLabel} accent="text-violet-300" />
          <MetricRow
            label={t.profiler.lod}
            value={lodText}
            accent="text-cyan-300"
            testId="profiler-lod"
          />
          <MetricRow
            label={t.profiler.objects}
            value={performanceMetrics.objectCount.toLocaleString()}
          />
          <MetricRow
            label={t.profiler.triangles}
            value={performanceMetrics.triangleCount.toLocaleString()}
            testId="profiler-triangles"
          />
          <MetricRow
            label={t.profiler.originalTris}
            value={performanceMetrics.originalTriangleCount.toLocaleString()}
            testId="profiler-original-triangles"
          />
          <MetricRow
            label={t.profiler.drawCalls}
            value={performanceMetrics.drawCalls.toLocaleString()}
            testId="profiler-draw-calls"
          />
          <MetricRow label={t.profiler.ram} value={ramLabel} testId="profiler-ram" />
          <MetricRow
            label={t.profiler.gpuMem}
            value={`${assetMemMb} MB`}
            testId="profiler-gpu-mem"
          />
          <MetricRow
            label={`${t.profiler.gpuGeos} / ${t.profiler.gpuTextures}`}
            value={`${performanceMetrics.gpuGeometryCount} / ${performanceMetrics.gpuTextureCount}`}
          />
          <MetricRow
            label={t.profiler.bvhTime}
            value={`${performanceMetrics.bvhBuildOrRefitMs.toFixed(1)} ms`}
            testId="profiler-bvh-time"
          />
          <MetricRow
            label={t.profiler.modelLoad}
            value={`${performanceMetrics.lastModelLoadMs.toFixed(1)} ms`}
            testId="profiler-model-load"
          />
        </div>
      </div>
    </section>
  );
}

function MetricRow({
  label,
  value,
  accent = 'text-slate-200',
  testId,
}: {
  label: string;
  value: string;
  accent?: string;
  testId?: string;
}) {
  return (
    <div className="py-1 flex items-center justify-between gap-2 text-[11px]">
      <span className="text-slate-400 truncate">{label}</span>
      <span
        className={`font-mono tabular-nums shrink-0 ${accent}`}
        dir="ltr"
        data-testid={testId}
      >
        {value}
      </span>
    </div>
  );
}
