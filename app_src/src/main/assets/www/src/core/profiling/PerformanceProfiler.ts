export type ActiveLodLabel = 'LOD 0 (Coarse)' | 'LOD 1 (Medium)' | 'Original' | 'N/A';

export interface PerformanceMetricsSnapshot {
  fps: number;
  frameTimeMs: number;
  objectCount: number;
  triangleCount: number;
  originalTriangleCount: number;
  drawCalls: number;
  ramUsedMb: number | null; // null if browser lacks performance.memory (non-Chromium)
  gpuGeometryCount: number;
  gpuTextureCount: number;
  gpuEstimatedBytes: number;
  bvhBuildOrRefitMs: number;
  lastModelLoadMs: number;
  activeEngineId: string;
  activeLodLabel: ActiveLodLabel;
  ptSamples: number;
  ptTargetSamples: number;
  updatedAt: number;
}

export interface PerformanceMemoryApi {
  usedJSHeapSize: number;
  totalJSHeapSize?: number;
}

export function readJsHeapMb(): number | null {
  if (typeof performance === 'undefined') return null;
  const mem = (performance as Performance & { memory?: PerformanceMemoryApi }).memory;
  if (!mem || typeof mem.usedJSHeapSize !== 'number') return null;
  return Math.round((mem.usedJSHeapSize / (1024 * 1024)) * 10) / 10;
}

export class PerformanceProfiler {
  private snapshot: PerformanceMetricsSnapshot = {
    fps: 0,
    frameTimeMs: 0,
    objectCount: 0,
    triangleCount: 0,
    originalTriangleCount: 0,
    drawCalls: 0,
    ramUsedMb: readJsHeapMb(),
    gpuGeometryCount: 0,
    gpuTextureCount: 0,
    gpuEstimatedBytes: 0,
    bvhBuildOrRefitMs: 0,
    lastModelLoadMs: 0,
    activeEngineId: 'three-webgl-foundation',
    activeLodLabel: 'Original',
    ptSamples: 0,
    ptTargetSamples: 0,
    updatedAt: Date.now(),
  };

  private frameDeltas: number[] = [];
  private lastTickMs = 0;
  private lastNotifyMs = 0;
  private listeners = new Set<(snap: PerformanceMetricsSnapshot) => void>();

  recordFrameRendered(
    frameDurationMs: number,
    stats: Partial<
      Omit<PerformanceMetricsSnapshot, 'fps' | 'frameTimeMs' | 'ramUsedMb' | 'updatedAt'>
    >,
  ): void {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const rawInterval = this.lastTickMs > 0 ? now - this.lastTickMs : Math.max(frameDurationMs, 16.67);
    this.lastTickMs = now;

    // On-demand renderers pause between interactions; an idle gap > 250ms is not a slow frame.
    const activeFrameTime = Math.max(frameDurationMs, 16.67);
    if (rawInterval > 250) {
      this.frameDeltas = [activeFrameTime];
    } else {
      this.frameDeltas.push(Math.max(rawInterval, frameDurationMs, 1));
      if (this.frameDeltas.length > 20) this.frameDeltas.shift();
    }

    const avgInterval =
      this.frameDeltas.reduce((acc, v) => acc + v, 0) / Math.max(1, this.frameDeltas.length);
    const fps = avgInterval > 0 ? Math.min(120, Math.round((1000 / avgInterval) * 10) / 10) : 0;

    this.snapshot = {
      ...this.snapshot,
      ...stats,
      fps,
      frameTimeMs: Math.round(Math.max(frameDurationMs, 0.01) * 10) / 10,
      ramUsedMb: readJsHeapMb(),
      updatedAt: Date.now(),
    };

    if (now - this.lastNotifyMs >= 200) {
      this.lastNotifyMs = now;
      this.emit();
    }
  }

  recordEventMetric(
    patch: Partial<Omit<PerformanceMetricsSnapshot, 'ramUsedMb' | 'updatedAt'>>,
  ): void {
    this.snapshot = {
      ...this.snapshot,
      ...patch,
      ramUsedMb: readJsHeapMb(),
      updatedAt: Date.now(),
    };
    this.emit();
  }

  getSnapshot(): PerformanceMetricsSnapshot {
    return { ...this.snapshot };
  }

  subscribe(listener: (snap: PerformanceMetricsSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    const copy = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(copy);
    }
  }
}
