import * as THREE from 'three';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import type { ModelAssetRegistry } from '../assets/ModelAssetRegistry';
import type { PbrTextureRegistry } from '../assets/PbrTextureRegistry';
import { intersectRayTLAS, type BLAS } from '../bvh/BVHBuilder';
import type {
  WorkerBuildBlasRequest,
  WorkerBuildBlasResponse,
} from '../bvh/BvhAndLodWorker';
import { CameraController, type CameraMode } from '../camera/CameraController';
import type { GeometryLodLevel } from '../geometry/MeshLodSystem';
import type { ActiveLodLabel, PerformanceProfiler } from '../profiling/PerformanceProfiler';
import type {
  CameraPoseState,
  CameraPreset,
  EngineMemoryStats,
  ExportImageOptions,
  IRenderEngine,
  PathTracerStatus,
  RenderEngineDescriptor,
  SceneUpdateHint,
  TransformMode,
  ViewportCallbacks,
  ViewportSettings,
} from './IRenderEngine';
import { clampSampleCount } from './AspectAndResolution';
import {
  DENOISE_DISPLAY_FRAGMENT_SHADER,
  FULLSCREEN_VERTEX_SHADER,
  PATH_TRACER_FRAGMENT_SHADER,
  PT_BLOOM_DOWNSAMPLE_FRAGMENT_SHADER,
  PT_BLOOM_PREFILTER_FRAGMENT_SHADER,
  PT_BLOOM_UPSAMPLE_FRAGMENT_SHADER,
} from './PathTracingShaders';
import {
  DEFAULT_RENDER_SETTINGS,
  MATERIAL_DEBUG_MODES,
  type RenderSettings,
} from './RenderSettings';
import {
  buildPackedSceneForPathTracer,
  collectPathTracerLights,
  collectPathTracerMaterialsAndAtlas,
  computeNodeWorldMatrices,
  MAT_TEXELS,
  PrimitiveGeometryCache,
  updateSceneTransformsForPathTracer,
  type PackedSceneForPathTracer,
} from './SceneBridge';
import { runTiledPathTracingExportSession } from './TiledPathTracingExportSession';
import {
  buildEmissiveTriangleLightPack,
  computeUnifiedStudioFillBalance,
  resolveUnifiedBackgroundState,
} from './UnifiedLightingSystem';
import { computeAtmosphereState } from '../world/WorldAtmosphereSystem';
import {
  ensureThreeEquirectCdfTexture,
  ensureThreeEquirectTexture,
  type WorldEnvironmentRegistry,
} from '../world/WorldEnvironmentLibrary';
import { DEFAULT_WORLD_SETTINGS, type WorldSettings } from '../world/WorldSettings';
import {
  isLightNodeType,
  type SceneNode,
  type SceneSnapshot,
  type TransformData,
} from '../scene/SceneNode';

const PT_OUTLINE_COMPOSITE_FRAG = `
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uMaskTex;
uniform vec2 uTexelSize;
void main() {
  float center = texture(uMaskTex, vUv).r;
  if (center > 0.5) discard;
  float maxN = 0.0;
  for (int dy = -2; dy <= 2; dy++) {
    for (int dx = -2; dx <= 2; dx++) {
      if (dx == 0 && dy == 0) continue;
      if (dx * dx + dy * dy > 5) continue;
      float s = texture(uMaskTex, clamp(vUv + vec2(float(dx), float(dy)) * uTexelSize, vec2(0.0), vec2(1.0))).r;
      maxN = max(maxN, s);
    }
  }
  if (maxN < 0.2) discard;
  fragColor = vec4(0.9804, 0.8000, 0.0824, 0.96); // #FACC15 yellow contour
}
`;

export const PATH_TRACING_DESCRIPTOR: RenderEngineDescriptor = {
  id: 'dimensix-path-tracer',
  name: 'Path Tracing Renderer',
  version: '3.2.0',
  description:
    'Monte Carlo BVH Path Tracer with 9-map PBR, Progressive Mesh LODs, TLAS refit, MIS, reflections, refraction, and denoising.',
  capabilities: {
    supportsShadows: true,
    supportsEnvironmentLighting: true,
    supportsTransformGizmo: true,
    supportsPostProcessing: true,
    supportsRayTracing: true,
    supportsSSGI: true,
  },
};

function detectSoftwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function lodToLabel(level: GeometryLodLevel, hasSimplifiable: boolean): ActiveLodLabel {
  if (!hasSimplifiable || level === 2) return 'Original';
  return level === 0 ? 'LOD 0 (Coarse)' : 'LOD 1 (Medium)';
}

interface OverlaySharedProxies {
  lightOcta: THREE.OctahedronGeometry;
  camBox: THREE.BoxGeometry;
  anchorBox: THREE.BoxGeometry;
  hiddenMat: THREE.MeshBasicMaterial;
}

function createOverlaySharedProxies(): OverlaySharedProxies {
  return {
    lightOcta: new THREE.OctahedronGeometry(0.18, 0),
    camBox: new THREE.BoxGeometry(0.38, 0.24, 0.48),
    anchorBox: new THREE.BoxGeometry(1, 1, 1),
    hiddenMat: new THREE.MeshBasicMaterial({ visible: false }),
  };
}

export class PathTracingViewportEngine implements IRenderEngine {
  readonly descriptor = PATH_TRACING_DESCRIPTOR;

  private container: HTMLElement | null = null;
  private callbacks: ViewportCallbacks | null = null;
  private assetRegistry: ModelAssetRegistry | null = null;
  private textureRegistry: PbrTextureRegistry | null = null;
  private worldEnvRegistry: WorldEnvironmentRegistry | null = null;
  private profiler: PerformanceProfiler | null = null;

  private renderer: THREE.WebGLRenderer | null = null;
  private ptCamera: THREE.PerspectiveCamera | null = null;
  private overlayScene: THREE.Scene | null = null;
  private overlayRoot = new THREE.Group();
  private gridHelper: THREE.GridHelper | null = null;
  private axesHelper: THREE.AxesHelper | null = null;
  private outlineScene = new THREE.Scene();
  private outlineGroup = new THREE.Group();
  private outlineMaskMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide });
  private outlineMaskTarget: THREE.WebGLRenderTarget | null = null;
  private outlineCompositeMaterial: THREE.ShaderMaterial | null = null;
  private transformControls: TransformControls | null = null;
  private overlayObjects = new Map<string, THREE.Object3D>();
  private overlayShared: OverlaySharedProxies | null = null;

  private quadScene = new THREE.Scene();
  private quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private quadGeo: THREE.PlaneGeometry | null = null;
  private quadMesh: THREE.Mesh | null = null;
  private ptMaterial: THREE.ShaderMaterial | null = null;
  private displayMaterial: THREE.ShaderMaterial | null = null;
  private bloomPrefilterMaterial: THREE.ShaderMaterial | null = null;
  private bloomDownsampleMaterial: THREE.ShaderMaterial | null = null;
  private bloomUpsampleMaterial: THREE.ShaderMaterial | null = null;
  private bloomMipTargets: THREE.WebGLRenderTarget[] = [];
  private bloomUpTargets: THREE.WebGLRenderTarget[] = [];

  private accumTargets: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget] | null = null;
  private accumWriteIdx = 0;

  // GPU Scene & BVH DataTextures
  private bvhNodesTex: THREE.DataTexture | null = null;
  private triTex: THREE.DataTexture | null = null;
  private instanceTex: THREE.DataTexture | null = null;
  private materialTex: THREE.DataTexture | null = null;
  private lightTex: THREE.DataTexture | null = null;
  private emissiveTriTex: THREE.DataTexture | null = null;
  private texArray: THREE.DataArrayTexture | null = null;
  private emptyEnvTex: THREE.DataTexture | null = null;

  private readonly cameraController = new CameraController();
  private readonly primitiveCache = new PrimitiveGeometryCache();
  private readonly blasCache = new Map<string, BLAS>();
  private bvhWorker: Worker | null = null;
  private workerPendingKeys = new Set<string>();
  private workerReqCounter = 1;

  private packedScene: PackedSceneForPathTracer | null = null;
  private activeLodLevel: GeometryLodLevel = 2;
  private hasSimplifiableGeometry = false;
  private lastBvhDurationMs = 0;

  private snapshot: SceneSnapshot = { nodes: [], selectedId: null, selectedSubmeshIndex: null };
  private renderSettings: RenderSettings = { ...DEFAULT_RENDER_SETTINGS };
  private worldSettings: WorldSettings = { ...DEFAULT_WORLD_SETTINGS };
  private viewportSettings: ViewportSettings = {
    showGrid: true,
    showAxes: true,
    snapToGrid: false,
    fov: 50,
  };
  private isSoftwareGl = false;
  private hasFloatColorBuffer = true;
  private viewportSize = { width: 1, height: 1 };
  private accumSize = { width: 1, height: 1 };
  private lastTapTime = 0;
  private lastTapNodeId: string | null = null;

  // Progressive & dynamic motion-adaptive state
  private sampleIndex = 0;
  private isInteracting = false;
  private interactionTimer = 0;
  private frameId = 0;
  private renderBusy = false;
  private renderDirty = false;
  private paused = false;
  private lastTransitionTime = 0;
  private disposed = false;

  // Pointer & Touch state
  private activePointers = new Map<number, { x: number; y: number }>();
  private pointerDownPos = { x: 0, y: 0 };
  private pointerTravel = 0;
  private isDraggingGizmo = false;
  private prevPinchDist = 0;
  private prevPinchCenter = { x: 0, y: 0 };
  private raycaster = new THREE.Raycaster();
  private pointerVec = new THREE.Vector2();
  private cleanupListeners: Array<() => void> = [];

  mount(container: HTMLElement, callbacks: ViewportCallbacks): void {
    this.container = container;
    this.callbacks = callbacks;
    this.disposed = false;
    this.isSoftwareGl = detectSoftwareWebGL();
    this.overlayShared = createOverlaySharedProxies();
    this.initBvhWorker();

    const width = Math.max(container.clientWidth, 1);
    const height = Math.max(container.clientHeight, 1);
    this.viewportSize = { width, height };

    try {
      const renderer = new THREE.WebGLRenderer({
        antialias: false,
        powerPreference: 'high-performance',
        preserveDrawingBuffer: true,
      });
      renderer.autoClear = false;
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.setPixelRatio(1);
      renderer.setSize(width, height, false);
      renderer.domElement.style.display = 'block';
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';
      renderer.domElement.style.touchAction = 'none';
      renderer.domElement.setAttribute('data-testid', 'dimensix-viewport-canvas');
      renderer.domElement.setAttribute('data-engine', this.descriptor.id);
      container.appendChild(renderer.domElement);
      this.renderer = renderer;

      const gl = renderer.getContext() as WebGL2RenderingContext;
      const hasFloat = Boolean(gl.getExtension('EXT_color_buffer_float'));
      if (!hasFloat) {
        gl.getExtension('EXT_color_buffer_half_float');
      }
      this.hasFloatColorBuffer = hasFloat;

      const ptCamera = new THREE.PerspectiveCamera(
        this.viewportSettings.fov,
        width / height,
        0.1,
        250,
      );
      this.ptCamera = ptCamera;
      this.applyCameraPose();

      const overlayScene = new THREE.Scene();
      this.overlayScene = overlayScene;
      overlayScene.add(this.overlayRoot);
      this.outlineScene.clear();
      this.outlineScene.add(this.outlineGroup);

      const grid = new THREE.GridHelper(24, 24, 0x38bdf8, 0x1e293b);
      grid.position.y = 0.002;
      const gridMat = grid.material as THREE.Material | THREE.Material[];
      (Array.isArray(gridMat) ? gridMat : [gridMat]).forEach((m) => {
        m.transparent = true;
        m.opacity = 0.36;
      });
      grid.visible = this.viewportSettings.showGrid;
      this.gridHelper = grid;
      overlayScene.add(grid);

      const axes = new THREE.AxesHelper(1.5);
      axes.position.y = 0.01;
      axes.visible = this.viewportSettings.showAxes;
      this.axesHelper = axes;
      overlayScene.add(axes);

      const gizmo = new TransformControls(ptCamera, renderer.domElement);
      gizmo.setSize(0.85);
      overlayScene.add(gizmo.getHelper());
      this.transformControls = gizmo;

      this.initFullscreenShaders();
      this.createAccumTargets(width, height);

      const onDraggingChanged = (event: { value: unknown }) => {
        this.isDraggingGizmo = Boolean(event.value);
        if (this.isDraggingGizmo) {
          this.triggerInteractiveMotion();
          this.resetAccumulation();
        } else {
          this.scheduleMotionSettle();
        }
      };

      const onObjectChange = () => {
        const obj = gizmo.object;
        if (!obj || !obj.userData.nodeId) return;
        this.triggerInteractiveMotion();
        this.updateSelectionHelper();
        const transform = this.extractTransform(obj);
        this.callbacks?.onNodeTransformPreview(String(obj.userData.nodeId), transform);
      };

      const onMouseUp = () => {
        const obj = gizmo.object;
        if (!obj || !obj.userData.nodeId) return;
        const transform = this.extractTransform(obj);
        this.callbacks?.onNodeTransformCommit(String(obj.userData.nodeId), transform);
        this.scheduleMotionSettle();
      };

      gizmo.addEventListener('dragging-changed', onDraggingChanged);
      gizmo.addEventListener('objectChange', onObjectChange);
      gizmo.addEventListener('mouseUp', onMouseUp);

      const dom = renderer.domElement;

      const onPointerDown = (e: PointerEvent) => {
        this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (this.activePointers.size === 1) {
          this.pointerDownPos = { x: e.clientX, y: e.clientY };
          this.pointerTravel = 0;
        } else if (this.activePointers.size === 2) {
          const pts = Array.from(this.activePointers.values());
          this.prevPinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
          this.prevPinchCenter = {
            x: (pts[0].x + pts[1].x) * 0.5,
            y: (pts[0].y + pts[1].y) * 0.5,
          };
        }
      };

      const onPointerMove = (e: PointerEvent) => {
        if (!this.activePointers.has(e.pointerId)) return;
        const prev = this.activePointers.get(e.pointerId)!;
        const dx = e.clientX - prev.x;
        const dy = e.clientY - prev.y;
        this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

        if (this.isDraggingGizmo || gizmo.dragging) return;

        if (this.activePointers.size === 1) {
          this.pointerTravel += Math.hypot(dx, dy);
          if (Math.abs(dx) > 0.25 || Math.abs(dy) > 0.25) {
            this.triggerInteractiveMotion();
            const isPan = e.buttons === 2 || e.buttons === 4 || e.shiftKey;
            if (isPan) {
              this.cameraController.pan(dx, dy);
            } else {
              this.cameraController.rotate(-dx * 0.0072, -dy * 0.0072);
            }
            this.applyCameraPose();
            this.resetAccumulation();
          }
        } else if (this.activePointers.size === 2) {
          const pts = Array.from(this.activePointers.values());
          const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
          const center = {
            x: (pts[0].x + pts[1].x) * 0.5,
            y: (pts[0].y + pts[1].y) * 0.5,
          };
          this.triggerInteractiveMotion();
          this.cameraController.pan(
            center.x - this.prevPinchCenter.x,
            center.y - this.prevPinchCenter.y,
          );
          const pinchDelta = this.prevPinchDist - dist;
          if (Math.abs(pinchDelta) > 0.25) {
            this.cameraController.zoom(pinchDelta * 0.01);
          }
          this.prevPinchDist = dist;
          this.prevPinchCenter = center;
          this.applyCameraPose();
          this.resetAccumulation();
        }
      };

      const onPointerUp = (e: PointerEvent) => {
        const wasSingle = this.activePointers.size === 1;
        this.activePointers.delete(e.pointerId);

        if (this.activePointers.size === 0 && this.isInteracting) {
          this.scheduleMotionSettle();
        } else if (this.activePointers.size === 1) {
          const rem = Array.from(this.activePointers.values())[0];
          this.pointerDownPos = { ...rem };
          this.pointerTravel = 10;
        }

        if (
          wasSingle &&
          !this.isDraggingGizmo &&
          !gizmo.dragging &&
          e.button === 0 &&
          this.pointerTravel <= 6 &&
          Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y) <= 6
        ) {
          this.pickAtPointer(e);
        }
      };

      const onWheel = (e: WheelEvent) => {
        e.preventDefault();
        this.triggerInteractiveMotion();
        this.cameraController.zoom(e.deltaY * 0.0012);
        this.applyCameraPose();
        this.resetAccumulation();
        this.scheduleMotionSettle();
      };

      const onContextMenu = (e: MouseEvent) => e.preventDefault();

      const onKeyDown = (e: KeyboardEvent) => {
        if (this.cameraController.getMode() !== 'free') return;
        const target = e.target as HTMLElement | null;
        if (
          target?.tagName === 'INPUT' ||
          target?.tagName === 'TEXTAREA' ||
          target?.tagName === 'SELECT'
        ) {
          return;
        }
        const step = 0.45;
        let moved = true;
        switch (e.key.toLowerCase()) {
          case 'w':
          case 'arrowup':
            this.cameraController.moveFree(step, 0, 0);
            break;
          case 's':
          case 'arrowdown':
            this.cameraController.moveFree(-step, 0, 0);
            break;
          case 'd':
          case 'arrowright':
            this.cameraController.moveFree(0, step, 0);
            break;
          case 'a':
          case 'arrowleft':
            this.cameraController.moveFree(0, -step, 0);
            break;
          case 'e':
            this.cameraController.moveFree(0, 0, step);
            break;
          case 'q':
            this.cameraController.moveFree(0, 0, -step);
            break;
          default:
            moved = false;
        }
        if (moved) {
          e.preventDefault();
          this.triggerInteractiveMotion();
          this.applyCameraPose();
          this.resetAccumulation();
          this.scheduleMotionSettle();
        }
      };

      const onContextLost = (e: Event) => {
        e.preventDefault();
        this.callbacks?.onEngineError?.('WebGL context lost in Path Tracer. Attempting recovery.');
      };

      const onContextRestored = () => {
        this.initFullscreenShaders();
        this.createAccumTargets(this.viewportSize.width, this.viewportSize.height);
        this.rebuildGpuScene(this.activeLodLevel);
        this.resetAccumulation();
      };

      dom.addEventListener('pointerdown', onPointerDown);
      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('pointercancel', onPointerUp);
      dom.addEventListener('wheel', onWheel, { passive: false });
      dom.addEventListener('contextmenu', onContextMenu);
      window.addEventListener('keydown', onKeyDown);
      dom.addEventListener('webglcontextlost', onContextLost);
      dom.addEventListener('webglcontextrestored', onContextRestored);

      this.cleanupListeners.push(() => {
        gizmo.removeEventListener('dragging-changed', onDraggingChanged);
        gizmo.removeEventListener('objectChange', onObjectChange);
        gizmo.removeEventListener('mouseUp', onMouseUp);
        dom.removeEventListener('pointerdown', onPointerDown);
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        window.removeEventListener('pointercancel', onPointerUp);
        dom.removeEventListener('wheel', onWheel);
        dom.removeEventListener('contextmenu', onContextMenu);
        window.removeEventListener('keydown', onKeyDown);
        dom.removeEventListener('webglcontextlost', onContextLost);
        dom.removeEventListener('webglcontextrestored', onContextRestored);
      });

      this.syncScene(this.snapshot);
      this.applyRenderSettingsAttributes();
      this.requestRender();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to initialize Path Tracing WebGL2';
      this.callbacks?.onEngineError?.(msg);
    }
  }

  unmount(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    window.clearTimeout(this.frameId);
    window.clearTimeout(this.interactionTimer);

    this.bvhWorker?.terminate();
    this.bvhWorker = null;
    this.workerPendingKeys.clear();
    this.blasCache.clear();

    for (const cleanup of this.cleanupListeners) cleanup();
    this.cleanupListeners = [];
    this.activePointers.clear();

    this.transformControls?.detach();
    this.transformControls?.dispose();
    this.transformControls = null;

    this.disposeOverlayObjects();
    if (this.overlayShared) {
      Object.values(this.overlayShared).forEach((r) => r.dispose());
      this.overlayShared = null;
    }

    this.outlineGroup.clear();
    this.outlineMaskMaterial.dispose();
    this.outlineMaskTarget?.dispose();
    this.outlineMaskTarget = null;
    this.outlineCompositeMaterial?.dispose();
    this.outlineCompositeMaterial = null;

    this.disposeGpuTextures();
    this.disposeAccumTargets();
    this.emptyEnvTex?.dispose();
    this.emptyEnvTex = null;
    this.quadGeo?.dispose();
    this.ptMaterial?.dispose();
    this.displayMaterial?.dispose();
    this.bloomPrefilterMaterial?.dispose();
    this.bloomDownsampleMaterial?.dispose();
    this.bloomUpsampleMaterial?.dispose();
    this.quadGeo = null;
    this.ptMaterial = null;
    this.displayMaterial = null;
    this.bloomPrefilterMaterial = null;
    this.bloomDownsampleMaterial = null;
    this.bloomUpsampleMaterial = null;

    this.primitiveCache.dispose();

    if (this.renderer) {
      this.renderer.domElement.remove();
      this.renderer.dispose();
      this.renderer = null;
    }

    this.overlayScene = null;
    this.ptCamera = null;
    this.container = null;
    this.callbacks = null;
  }

  setAssetRegistry(registry: ModelAssetRegistry): void {
    this.assetRegistry = registry;
  }

  setTextureRegistry(registry: PbrTextureRegistry): void {
    this.textureRegistry = registry;
  }

  setWorldEnvironmentRegistry(registry: WorldEnvironmentRegistry): void {
    this.worldEnvRegistry = registry;
  }

  setProfiler(profiler: PerformanceProfiler): void {
    this.profiler = profiler;
  }

  setWorldSettings(world: WorldSettings): void {
    this.worldSettings = { ...world };
    this.resetAccumulation();
  }

  syncScene(snapshot: SceneSnapshot): void {
    this.snapshot = snapshot;
    if (!this.renderer || !this.overlayScene) return;

    this.rebuildOverlayScene(snapshot);
    this.detectSimplifiableGeometry(snapshot);
    this.activeLodLevel = this.hasSimplifiableGeometry ? 0 : 2;
    this.rebuildGpuScene(this.activeLodLevel);
    if (this.hasSimplifiableGeometry) {
      this.scheduleAsyncWorkerBlasPrebuild(snapshot);
    }
    this.setSelection(snapshot.selectedId, snapshot.selectedSubmeshIndex ?? null);
    this.resetAccumulation();
  }

  updateNode(node: SceneNode, hint: SceneUpdateHint = 'full'): void {
    const idx = this.snapshot.nodes.findIndex((n) => n.id === node.id);
    const prevVisible = idx >= 0 ? this.snapshot.nodes[idx].visible : node.visible;
    if (idx >= 0) {
      this.snapshot.nodes[idx] = node;
    } else {
      this.syncScene(this.snapshot);
      return;
    }

    if (!this.renderer || !this.overlayScene) return;

    if (hint === 'meta') {
      const ov = this.overlayObjects.get(node.id);
      if (ov) ov.name = node.name;
      return;
    }

    if (hint === 'transform' && prevVisible === node.visible && this.packedScene) {
      this.syncOverlayTransformsInPlace();
      this.updateSelectionHelper();

      const t0 = performance.now();
      const res = updateSceneTransformsForPathTracer(
        this.snapshot,
        this.assetRegistry,
        this.primitiveCache,
        this.packedScene,
      );
      this.lastBvhDurationMs = Math.round((performance.now() - t0) * 10) / 10;
      this.packedScene = res.packed;

      this.uploadTransformedBvhToGpu(res.nodesReallocated, res.instancesReallocated);
      this.profiler?.recordEventMetric({ bvhBuildOrRefitMs: this.lastBvhDurationMs });
      this.resetAccumulation();
      return;
    }

    if (hint === 'material' && prevVisible === node.visible && this.packedScene) {
      const matPack = collectPathTracerMaterialsAndAtlas(
        this.snapshot,
        this.assetRegistry,
        this.textureRegistry,
      );
      const emPack = buildEmissiveTriangleLightPack(
        this.packedScene.bvh,
        matPack.materialsData,
        MAT_TEXELS,
      );
      this.packedScene = {
        ...this.packedScene,
        ...matPack,
        ...emPack,
        totalMemoryBytes:
          this.packedScene.gpuBvh.estimatedGpuBytes +
          matPack.materialsData.byteLength +
          matPack.texArrayData.byteLength +
          emPack.emissiveTriData.byteLength,
      };
      this.uploadMaterialAndAtlasToGpu();
      this.uploadEmissiveTrisToGpu();
      this.resetAccumulation();
      return;
    }

    if (hint === 'light' && prevVisible === node.visible && this.packedScene) {
      const lightPack = collectPathTracerLights(this.snapshot);
      this.packedScene = {
        ...this.packedScene,
        ...lightPack,
      };
      this.syncOverlayLightColors(node);
      this.uploadLightsToGpu();
      this.resetAccumulation();
      return;
    }

    // Structural or visibility change
    this.syncScene(this.snapshot);
  }

  setSelection(nodeId: string | null, submeshIndex: number | null = null): void {
    this.snapshot = {
      ...this.snapshot,
      selectedId: nodeId,
      selectedSubmeshIndex: nodeId ? submeshIndex : null,
    };
    if (!this.overlayScene || !this.transformControls) return;

    if (!nodeId || !this.overlayObjects.has(nodeId)) {
      this.transformControls.detach();
      this.outlineGroup.clear();
      this.requestRender();
      return;
    }

    const obj = this.overlayObjects.get(nodeId)!;
    if (obj.visible) {
      this.transformControls.attach(obj);
    } else {
      this.transformControls.detach();
    }

    this.updateSelectionHelper();
    this.requestRender();
  }

  setTransformMode(mode: TransformMode): void {
    this.transformControls?.setMode(mode);
    this.requestRender();
  }

  setViewportSettings(settings: ViewportSettings): void {
    this.viewportSettings = { ...settings };
    if (this.gridHelper) this.gridHelper.visible = settings.showGrid;
    if (this.axesHelper) this.axesHelper.visible = settings.showAxes;
    if (this.transformControls) {
      this.transformControls.translationSnap = settings.snapToGrid ? 0.25 : null;
      this.transformControls.rotationSnap = settings.snapToGrid
        ? THREE.MathUtils.degToRad(15)
        : null;
      this.transformControls.scaleSnap = settings.snapToGrid ? 0.1 : null;
    }
    if (this.ptCamera && Math.abs(this.ptCamera.fov - settings.fov) > 0.1) {
      this.ptCamera.fov = settings.fov;
      this.ptCamera.updateProjectionMatrix();
      this.resetAccumulation();
    }
    this.requestRender();
  }

  setRenderSettings(settings: RenderSettings): void {
    this.renderSettings = { ...settings };
    this.applyRenderSettingsAttributes();
    this.resizeAccumTargetsForCurrentState();
    this.resetAccumulation();
  }

  setCameraMode(mode: CameraMode): void {
    this.cameraController.setMode(mode);
    this.applyCameraPose();
    this.requestRender();
  }

  setCameraPreset(preset: CameraPreset): void {
    this.triggerInteractiveMotion();
    this.cameraController.setPreset(preset, this.isSoftwareGl);
    this.lastTransitionTime = performance.now();
    this.applyCameraPose();
    this.resetAccumulation();
    if (this.isSoftwareGl) this.scheduleMotionSettle();
  }

  moveCameraFree(forward: number, right: number, up: number): void {
    this.triggerInteractiveMotion();
    this.cameraController.moveFree(forward, right, up);
    this.applyCameraPose();
    this.resetAccumulation();
    this.scheduleMotionSettle();
  }

  resetCamera(): void {
    this.triggerInteractiveMotion();
    this.cameraController.reset(this.isSoftwareGl);
    this.lastTransitionTime = performance.now();
    this.applyCameraPose();
    this.resetAccumulation();
    if (this.isSoftwareGl) this.scheduleMotionSettle();
  }

  focusSelected(): void {
    const selectedObj = this.snapshot.selectedId
      ? this.overlayObjects.get(this.snapshot.selectedId)
      : null;
    const center = new THREE.Vector3(0, 0.5, 0);
    let radius = 1.6;
    if (selectedObj) {
      selectedObj.getWorldPosition(center);
      const box = new THREE.Box3().setFromObject(selectedObj);
      const sphere = new THREE.Sphere();
      box.getBoundingSphere(sphere);
      if (Number.isFinite(sphere.radius) && sphere.radius > 0.1) {
        radius = sphere.radius;
      }
    }
    this.triggerInteractiveMotion();
    this.cameraController.focusOn(
      { x: center.x, y: center.y, z: center.z },
      radius,
      this.isSoftwareGl,
    );
    this.lastTransitionTime = performance.now();
    this.applyCameraPose();
    this.resetAccumulation();
    if (this.isSoftwareGl) this.scheduleMotionSettle();
  }

  alignViewToNode(nodeId: string): void {
    const node = this.snapshot.nodes.find((n) => n.id === nodeId);
    const obj = this.overlayObjects.get(nodeId);
    if (!node || !obj) return;
    const worldPos = new THREE.Vector3();
    obj.getWorldPosition(worldPos);
    this.cameraController.alignToPose(
      { x: worldPos.x, y: worldPos.y, z: worldPos.z },
      node.transform.rotation,
    );
    if (node.camera && this.ptCamera) {
      this.ptCamera.fov = node.camera.fov;
      this.ptCamera.near = node.camera.near;
      this.ptCamera.far = node.camera.far;
      this.ptCamera.updateProjectionMatrix();
    }
    this.applyCameraPose();
    this.resetAccumulation();
  }

  getCameraState(): CameraPoseState {
    return this.cameraController.getState();
  }

  setCameraState(state: CameraPoseState): void {
    this.cameraController.setState(state);
    this.applyCameraPose();
    this.resetAccumulation();
  }

  resize(width: number, height: number): void {
    this.viewportSize = { width: Math.max(width, 1), height: Math.max(height, 1) };
    if (!this.renderer || !this.ptCamera) return;
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(this.viewportSize.width, this.viewportSize.height, false);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.ptCamera.aspect = this.viewportSize.width / this.viewportSize.height;
    this.ptCamera.updateProjectionMatrix();
    this.resizeAccumTargetsForCurrentState();
    this.resetAccumulation();
  }

  getMemoryStats(): EngineMemoryStats {
    return {
      bvhBytes: this.packedScene?.gpuBvh.estimatedGpuBytes ?? 0,
      textureBytes: this.packedScene
        ? this.packedScene.texArrayData.byteLength +
          (this.textureRegistry?.getEstimatedMemoryBytes() ?? 0)
        : 0,
      triangleCount: this.packedScene?.gpuBvh.totalInstancedTriangles ?? 0,
    };
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    if (!paused) {
      this.requestRender();
    }
  }

  requestRender(): void {
    if (
      this.disposed ||
      this.paused ||
      !this.renderer ||
      !this.ptMaterial ||
      !this.displayMaterial ||
      !this.accumTargets
    ) {
      return;
    }
    if (this.renderBusy) {
      this.renderDirty = true;
      return;
    }
    this.renderBusy = true;

    this.frameId = requestAnimationFrame(() => {
      if (
        this.disposed ||
        !this.renderer ||
        !this.ptMaterial ||
        !this.displayMaterial ||
        !this.accumTargets
      ) {
        this.renderBusy = false;
        return;
      }

      this.renderDirty = false;
      const now = performance.now();
      const dt = Math.min((now - (this.lastTransitionTime || now)) / 1000, 0.05);
      this.lastTransitionTime = now;

      const transitioning = this.cameraController.stepTransition(dt, this.isSoftwareGl);
      if (transitioning) {
        this.applyCameraPose();
        this.sampleIndex = 0;
        this.accumWriteIdx = 0;
      }

      // Progressive Mesh LOD step-up when static accumulation settles:
      // NEVER mix samples from different LOD levels — strictly reset accumulation upon upgrade!
      if (!this.isInteracting && !transitioning && this.hasSimplifiableGeometry) {
        if (this.activeLodLevel === 0 && this.sampleIndex >= 5) {
          this.activeLodLevel = 1;
          this.rebuildGpuScene(1);
          this.sampleIndex = 0;
          this.accumWriteIdx = 0;
        } else if (this.activeLodLevel === 1 && this.sampleIndex >= 8) {
          this.activeLodLevel = 2;
          this.rebuildGpuScene(2);
          this.sampleIndex = 0;
          this.accumWriteIdx = 0;
        }
      }

      const maxSamples = this.getActiveSampleCap();
      const shouldTraceMore = this.sampleIndex < maxSamples;

      const frameStart = performance.now();
      if (shouldTraceMore) {
        this.traceSingleSampleIntoAccum(this.sampleIndex);
        this.sampleIndex++;
      }

      this.presentDisplayAndOverlay();
      const frameDurationMs = performance.now() - frameStart;

      this.emitStatus(maxSamples);
      this.pushProfilerMetrics(frameDurationMs, maxSamples);

      const needNextFrame =
        transitioning ||
        this.sampleIndex < maxSamples ||
        (!this.isInteracting && this.activeLodLevel < 2 && this.hasSimplifiableGeometry) ||
        this.renderDirty;

      const finish = () => {
        this.renderBusy = false;
        if (!this.disposed && (needNextFrame || this.renderDirty)) {
          this.requestRender();
        }
      };

      if (this.isSoftwareGl) {
        this.afterDraw(finish);
      } else {
        finish();
      }
    });
  }

  /**
   * Chunked/tiled progressive Path Tracing export returning a clean PNG Blob
   * (zero gizmos, grid, or UI overlays) supporting up to 1024 SPP & 4K+ resolution.
   */
  async exportImage(options: ExportImageOptions): Promise<Blob> {
    if (options.signal?.aborted) {
      throw new Error('Export cancelled.');
    }

    const exportW = Math.max(64, Math.round(options.width));
    const exportH = Math.max(64, Math.round(options.height));
    const totalSamples = clampSampleCount(options.samples);

    // Ensure full Original geometry (LOD 2) + latest PBR textures are packed for final export
    if (!this.packedScene || this.packedScene.lodLevel !== 2) {
      this.activeLodLevel = 2;
      this.packedScene = buildPackedSceneForPathTracer(
        this.snapshot,
        this.assetRegistry,
        this.primitiveCache,
        {
          textureRegistry: this.textureRegistry,
          lodLevel: 2,
          blasCache: this.blasCache,
        },
      );
    }

    const pose = this.cameraController.getPose();
    const fovDeg = this.ptCamera?.fov ?? this.viewportSettings.fov;

    const exportCanvas = options.targetCanvas ?? document.createElement('canvas');
    if (exportCanvas.width !== exportW || exportCanvas.height !== exportH) {
      exportCanvas.width = exportW;
      exportCanvas.height = exportH;
    }
    const ctx = exportCanvas.getContext('2d');
    if (!ctx) throw new Error('Failed to create 2D export canvas.');

    ctx.fillStyle = '#090D16';
    ctx.fillRect(0, 0, exportW, exportH);

    this.paused = true;
    this.emitStatus(totalSamples, 'exporting', 0);

    const uploadedEnv =
      this.worldSettings.environmentMode === 'hdri' && this.worldSettings.uploadedHdriId
        ? this.worldEnvRegistry?.get(this.worldSettings.uploadedHdriId) ?? null
        : null;

    try {
      await runTiledPathTracingExportSession({
        packedScene: this.packedScene,
        cameraPose: pose,
        fovDeg,
        width: exportW,
        height: exportH,
        samples: totalSamples,
        renderSettings: options.renderSettings,
        worldSettings: this.worldSettings,
        worldEnvAsset: uploadedEnv,
        pauseController: options.pauseController,
        signal: options.signal,
        onTileOutput: (tile) => {
          const imgData = ctx.createImageData(tile.tw, tile.th);
          imgData.data.set(tile.rgba8);
          ctx.putImageData(imgData, tile.tx, tile.tyTop);
          options.onTileOutput?.(tile);
        },
        onProgress: (ev) => {
          this.emitStatus(ev.totalSamples, 'exporting', ev.currentSample);
          options.onTiledProgress?.(ev);
          options.onProgress?.(ev.progress01, ev.currentSample, ev.totalSamples);
        },
      });

      const blob = await new Promise<Blob>((resolve, reject) => {
        exportCanvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('Failed to encode exported PNG.'))),
          'image/png',
        );
      });
      return blob;
    } finally {
      this.paused = false;
      this.emitStatus(this.getActiveSampleCap());
      this.requestRender();
    }
  }

  // --- Worker BLAS Prebuilding & Progressive LOD Helpers ---

  private initBvhWorker(): void {
    if (typeof Worker === 'undefined') return;
    try {
      const worker = new Worker(new URL('../bvh/BvhAndLodWorker.ts', import.meta.url), {
        type: 'module',
      });
      worker.onmessage = (event: MessageEvent<WorkerBuildBlasResponse>) => {
        if (this.disposed) return;
        const msg = event.data;
        if (msg.type !== 'blasBuilt') return;
        this.workerPendingKeys.delete(msg.geometryKey);
        this.blasCache.set(msg.geometryKey, msg.blas);
      };
      this.bvhWorker = worker;
    } catch {
      this.bvhWorker = null;
    }
  }

  private detectSimplifiableGeometry(snapshot: SceneSnapshot): void {
    let simplifiable = false;
    if (this.assetRegistry) {
      for (const node of snapshot.nodes) {
        if (!node.visible || node.type !== 'model' || !node.modelAsset) continue;
        const asset = this.assetRegistry.get(node.modelAsset.assetId);
        if (asset?.parts.some((p) => p.lodSet?.isSimplifiable)) {
          simplifiable = true;
          break;
        }
      }
    }
    this.hasSimplifiableGeometry = simplifiable;
  }

  private scheduleAsyncWorkerBlasPrebuild(snapshot: SceneSnapshot): void {
    if (!this.bvhWorker || !this.assetRegistry) return;

    for (const node of snapshot.nodes) {
      if (!node.visible || node.type !== 'model' || !node.modelAsset) continue;
      const asset = this.assetRegistry.get(node.modelAsset.assetId);
      if (!asset) continue;

      for (const part of asset.parts) {
        if (!part.lodSet?.isSimplifiable) continue;
        const tiers: Array<{ lod: 1 | 2; geo: THREE.BufferGeometry; submeshes?: typeof part.submeshes }> = [
          { lod: 1, geo: part.lodSet.lod1, submeshes: part.lodSet.lod1Submeshes },
          { lod: 2, geo: part.lodSet.original, submeshes: part.submeshes },
        ];

        for (const t of tiers) {
          const geoKey = `${part.geometryKey}:lod${t.lod}`;
          if (this.blasCache.has(geoKey) || this.workerPendingKeys.has(geoKey)) continue;
          const posAttr = t.geo.getAttribute('position');
          if (!posAttr) continue;

          this.workerPendingKeys.add(geoKey);
          const normAttr = t.geo.getAttribute('normal');
          const uvAttr = t.geo.getAttribute('uv');
          const idxAttr = t.geo.getIndex();

          const req: WorkerBuildBlasRequest = {
            type: 'buildBlas',
            requestId: this.workerReqCounter++,
            geometryKey: geoKey,
            positions: new Float32Array(posAttr.array as ArrayLike<number>),
            normals: normAttr ? new Float32Array(normAttr.array as ArrayLike<number>) : undefined,
            uvs: uvAttr ? new Float32Array(uvAttr.array as ArrayLike<number>) : undefined,
            indices: idxAttr
              ? idxAttr.array instanceof Uint32Array
                ? new Uint32Array(idxAttr.array)
                : new Uint16Array(idxAttr.array as ArrayLike<number>)
              : undefined,
            submeshes: t.submeshes ?? [],
          };
          this.bvhWorker.postMessage(req);
        }
      }
    }
  }

  // --- Internal Pipeline & Resource Helpers ---

  private initFullscreenShaders(): void {
    this.quadGeo?.dispose();
    this.ptMaterial?.dispose();
    this.displayMaterial?.dispose();
    this.bloomPrefilterMaterial?.dispose();
    this.bloomDownsampleMaterial?.dispose();
    this.bloomUpsampleMaterial?.dispose();
    this.outlineCompositeMaterial?.dispose();
    this.emptyEnvTex?.dispose();

    const emptyRGBA32 = new THREE.DataTexture(new Float32Array(4), 1, 1, THREE.RGBAFormat, THREE.FloatType);
    emptyRGBA32.needsUpdate = true;
    const emptyTexArray = new THREE.DataArrayTexture(new Uint8Array(4), 1, 1, 1);
    emptyTexArray.format = THREE.RGBAFormat;
    emptyTexArray.type = THREE.UnsignedByteType;
    emptyTexArray.needsUpdate = true;
    this.emptyEnvTex = new THREE.DataTexture(new Float32Array(4), 1, 1, THREE.RGBAFormat, THREE.FloatType);
    this.emptyEnvTex.needsUpdate = true;

    this.ptMaterial = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: FULLSCREEN_VERTEX_SHADER,
      fragmentShader: PATH_TRACER_FRAGMENT_SHADER,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        uPrevAccumTex: { value: null },
        uBvhNodesTex: { value: emptyRGBA32 },
        uTriTex: { value: emptyRGBA32 },
        uInstanceTex: { value: emptyRGBA32 },
        uMaterialTex: { value: emptyRGBA32 },
        uLightTex: { value: emptyRGBA32 },
        uEmissiveTriTex: { value: emptyRGBA32 },
        uTexArray: { value: emptyTexArray },
        uTexLayerSize: { value: 512 },
        uTexLayerCount: { value: 1 },
        uDebugMode: { value: 0 },
        uBvhNodesWidth: { value: 1 },
        uTriWidth: { value: 1 },
        uInstanceWidth: { value: 1 },
        uMaterialWidth: { value: 1 },
        uEmissiveTriWidth: { value: 250 },
        uInstanceCount: { value: 0 },
        uLightCount: { value: 0 },
        uEmissiveTriCount: { value: 0 },
        uEmissiveTotalPower: { value: 0 },
        uSunDirectScale: { value: 1.0 },
        uResolution: { value: new THREE.Vector2(1, 1) },
        uTileOrigin: { value: new THREE.Vector2(0, 0) },
        uSampleIndex: { value: 0 },
        uAccumReset: { value: 0 },
        uOutputSumMode: { value: 0 },
        uMaxBounces: { value: 4 },
        uCamPos: { value: new THREE.Vector3() },
        uCamForward: { value: new THREE.Vector3(0, 0, -1) },
        uCamRight: { value: new THREE.Vector3(1, 0, 0) },
        uCamUp: { value: new THREE.Vector3(0, 1, 0) },
        uTanHalfFov: { value: Math.tan(THREE.MathUtils.degToRad(25)) },
        uAspect: { value: 1 },
        uDofEnabled: { value: 0 },
        uDofFocus: { value: 8 },
        uDofAperture: { value: 0.02 },
        uEnvIntensity: { value: 1 },
        uWorldEnvTex: { value: this.emptyEnvTex },
        uWorldEnvCdfTex: { value: this.emptyEnvTex },
        uWorldEnvCdfValid: { value: 0 },
        uWorldEnvCdfSize: { value: new THREE.Vector2(128, 64) },
        uWorldEnvMode: { value: 0 },
        uWorldEnvRotation: { value: 0 },
        uSkyVisible: { value: 1.0 },
        uEnvLightingEnabled: { value: 1.0 },
        uBackgroundColor: { value: new THREE.Vector3(0.21586, 0.21586, 0.21586) },
        uZenithColor: { value: new THREE.Vector3(0.16, 0.44, 0.88) },
        uHorizonColor: { value: new THREE.Vector3(0.62, 0.82, 0.98) },
        uNadirColor: { value: new THREE.Vector3(0.1, 0.14, 0.22) },
        uSunDir: { value: new THREE.Vector3(0.4, 0.7, 0.5) },
        uSunColor: { value: new THREE.Vector3(1.0, 0.96, 0.9) },
        uSunIntensity: { value: 1.5 },
        uSunElevation: { value: 45 },
        uMoonDir: { value: new THREE.Vector3(-0.4, -0.7, -0.5) },
        uMoonColor: { value: new THREE.Vector3(0.62, 0.76, 1.0) },
        uMoonIntensity: { value: 0.0 },
        uStarVisibility: { value: 0.0 },
        uStarDensity: { value: 0.65 },
        uDayFactor: { value: 1.0 },
        uTwilightFactor: { value: 0.0 },
        uCloudsEnabled: { value: 1.0 },
        uCloudDensity: { value: 0.32 },
        uCloudCoverage: { value: 0.35 },
        uCloudAltitude: { value: 0.52 },
        uCloudOffset: { value: 0.0 },
        uCloudTint: { value: new THREE.Vector3(1, 1, 1) },
        uCloudAtten: { value: 1.0 },
        uFogEnabled: { value: 0.0 },
        uFogColor: { value: new THREE.Vector3(0.7, 0.78, 0.88) },
        uFogDensity: { value: 0.0 },
        uFogStart: { value: 12.0 },
        uFogEnd: { value: 95.0 },
        uHeightFog: { value: 0.35 },
      },
    });

    this.bloomPrefilterMaterial = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: FULLSCREEN_VERTEX_SHADER,
      fragmentShader: PT_BLOOM_PREFILTER_FRAGMENT_SHADER,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        uAccumTex: { value: null },
        uTexelSize: { value: new THREE.Vector2(1 / 256, 1 / 256) },
        uExposure: { value: 1.0 },
        uBloomThreshold: { value: 0.85 },
      },
    });

    this.bloomDownsampleMaterial = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: FULLSCREEN_VERTEX_SHADER,
      fragmentShader: PT_BLOOM_DOWNSAMPLE_FRAGMENT_SHADER,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        uSourceTex: { value: null },
        uTexelSize: { value: new THREE.Vector2(1 / 256, 1 / 256) },
      },
    });

    this.bloomUpsampleMaterial = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: FULLSCREEN_VERTEX_SHADER,
      fragmentShader: PT_BLOOM_UPSAMPLE_FRAGMENT_SHADER,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        uSourceTex: { value: null },
        uHigherMipTex: { value: null },
        uTexelSize: { value: new THREE.Vector2(1 / 256, 1 / 256) },
        uBloomRadius: { value: 0.45 },
        uMipWeight: { value: 0.72 },
      },
    });

    this.displayMaterial = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: FULLSCREEN_VERTEX_SHADER,
      fragmentShader: DENOISE_DISPLAY_FRAGMENT_SHADER,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        uAccumTex: { value: null },
        uBloomTex: { value: this.emptyEnvTex },
        uTexelSize: { value: new THREE.Vector2(1, 1) },
        uSampleCount: { value: 1 },
        uDenoiseStrength: { value: 0.85 },
        uExposure: { value: 1.1 },
        uContrast: { value: 1.0 },
        uGamma: { value: 2.2 },
        uToneMappingMode: { value: 2 },
        uBypassToneMap: { value: 0 },
        uBloomEnabled: { value: 1.0 },
        uBloomIntensity: { value: 0.65 },
      },
    });

    this.outlineCompositeMaterial = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: FULLSCREEN_VERTEX_SHADER,
      fragmentShader: PT_OUTLINE_COMPOSITE_FRAG,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        uMaskTex: { value: null },
        uTexelSize: { value: new THREE.Vector2(1 / 512, 1 / 512) },
      },
    });

    this.quadGeo = new THREE.PlaneGeometry(2, 2);
    this.quadMesh = new THREE.Mesh(this.quadGeo, this.ptMaterial);
    this.quadScene.clear();
    this.quadScene.add(this.quadMesh);
  }

  private getEffectiveResolutionScale(): number {
    if (this.isInteracting) {
      return this.isSoftwareGl ? 0.3 : 0.42;
    }
    const s = this.renderSettings;
    const previewMult =
      s.previewQuality === 'low' ? 0.55 : s.previewQuality === 'medium' ? 0.78 : 1.0;
    const perfMult = s.performanceMode ? 0.7 : 1.0;
    const base = this.isSoftwareGl ? 0.55 : 0.92;
    return THREE.MathUtils.clamp(base * s.renderScale * previewMult * perfMult, 0.25, 1.35);
  }

  private getActiveSampleCap(): number {
    if (this.isInteracting) return 5;
    if (this.renderSettings.performanceMode || this.renderSettings.renderQuality === 'draft') {
      return this.isSoftwareGl ? 16 : 32;
    }
    if (this.renderSettings.renderQuality === 'high') {
      return this.isSoftwareGl ? 32 : 96;
    }
    return this.isSoftwareGl ? 24 : 64;
  }

  private createAccumTargets(cssWidth: number, cssHeight: number): void {
    this.disposeAccumTargets();
    const scale = this.getEffectiveResolutionScale();
    const w = Math.max(64, Math.round(cssWidth * scale));
    const h = Math.max(64, Math.round(cssHeight * scale));
    this.accumSize = { width: w, height: h };

    let texType: THREE.TextureDataType = this.hasFloatColorBuffer ? THREE.FloatType : THREE.HalfFloatType;
    const makeOpts = (t: THREE.TextureDataType): THREE.RenderTargetOptions => ({
      type: t,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
    });

    let opts = makeOpts(texType);
    let rt0 = new THREE.WebGLRenderTarget(w, h, opts);
    let rt1 = new THREE.WebGLRenderTarget(w, h, opts);

    if (this.renderer && texType === THREE.FloatType) {
      const gl = this.renderer.getContext() as WebGL2RenderingContext;
      this.renderer.setRenderTarget(rt0);
      const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
      this.renderer.setRenderTarget(null);
      if (status !== gl.FRAMEBUFFER_COMPLETE) {
        rt0.dispose();
        rt1.dispose();
        gl.getExtension('EXT_color_buffer_half_float');
        texType = THREE.HalfFloatType;
        opts = makeOpts(texType);
        rt0 = new THREE.WebGLRenderTarget(w, h, opts);
        rt1 = new THREE.WebGLRenderTarget(w, h, opts);
      }
    }

    this.accumTargets = [rt0, rt1];

    // 5-level HDR Bloom pyramid (M0..M4 downsampled + U0..U3 upsampled)
    this.bloomMipTargets = [];
    this.bloomUpTargets = [];
    let mw = w;
    let mh = h;
    for (let lvl = 0; lvl < 5; lvl++) {
      mw = Math.max(4, Math.floor(mw * 0.5));
      mh = Math.max(4, Math.floor(mh * 0.5));
      this.bloomMipTargets.push(new THREE.WebGLRenderTarget(mw, mh, opts));
      if (lvl < 4) {
        this.bloomUpTargets.push(new THREE.WebGLRenderTarget(mw, mh, opts));
      }
    }

    const ow = Math.max(64, Math.round(cssWidth));
    const oh = Math.max(64, Math.round(cssHeight));
    this.outlineMaskTarget = new THREE.WebGLRenderTarget(ow, oh, {
      type: THREE.UnsignedByteType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      stencilBuffer: false,
    });
    this.accumWriteIdx = 0;
  }

  private resizeAccumTargetsForCurrentState(): void {
    if (!this.accumTargets) {
      this.createAccumTargets(this.viewportSize.width, this.viewportSize.height);
      return;
    }
    const scale = this.getEffectiveResolutionScale();
    const nextW = Math.max(64, Math.round(this.viewportSize.width * scale));
    const nextH = Math.max(64, Math.round(this.viewportSize.height * scale));
    if (nextW !== this.accumSize.width || nextH !== this.accumSize.height) {
      this.accumSize = { width: nextW, height: nextH };
      this.accumTargets[0].setSize(nextW, nextH);
      this.accumTargets[1].setSize(nextW, nextH);
      let mw = nextW;
      let mh = nextH;
      for (let lvl = 0; lvl < this.bloomMipTargets.length; lvl++) {
        mw = Math.max(4, Math.floor(mw * 0.5));
        mh = Math.max(4, Math.floor(mh * 0.5));
        this.bloomMipTargets[lvl]?.setSize(mw, mh);
        if (lvl < this.bloomUpTargets.length) {
          this.bloomUpTargets[lvl]?.setSize(mw, mh);
        }
      }
    }
    if (this.outlineMaskTarget) {
      const ow = Math.max(64, Math.round(this.viewportSize.width));
      const oh = Math.max(64, Math.round(this.viewportSize.height));
      if (this.outlineMaskTarget.width !== ow || this.outlineMaskTarget.height !== oh) {
        this.outlineMaskTarget.setSize(ow, oh);
      }
    }
  }

  private disposeAccumTargets(): void {
    if (this.accumTargets) {
      this.accumTargets[0].dispose();
      this.accumTargets[1].dispose();
      this.accumTargets = null;
    }
    for (const rt of this.bloomMipTargets) rt.dispose();
    for (const rt of this.bloomUpTargets) rt.dispose();
    this.bloomMipTargets = [];
    this.bloomUpTargets = [];
    this.outlineMaskTarget?.dispose();
    this.outlineMaskTarget = null;
  }

  private triggerInteractiveMotion(): void {
    window.clearTimeout(this.interactionTimer);
    if (!this.isInteracting) {
      this.isInteracting = true;
      if (this.hasSimplifiableGeometry && this.activeLodLevel !== 0) {
        this.activeLodLevel = 0;
        this.rebuildGpuScene(0);
      }
      this.resizeAccumTargetsForCurrentState();
      this.emitStatus(this.getActiveSampleCap());
    }
  }

  private scheduleMotionSettle(): void {
    window.clearTimeout(this.interactionTimer);
    this.interactionTimer = window.setTimeout(() => {
      if (this.disposed) return;
      this.isInteracting = false;
      this.resizeAccumTargetsForCurrentState();
      this.resetAccumulation();
    }, 220);
  }

  private resetAccumulation(): void {
    this.sampleIndex = 0;
    this.accumWriteIdx = 0;
    this.emitStatus(this.getActiveSampleCap());
    this.requestRender();
  }

  private makeFloatTex(data: Float32Array, w: number, h: number): THREE.DataTexture {
    const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.FloatType);
    tex.minFilter = THREE.NearestFilter;
    tex.magFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.needsUpdate = true;
    return tex;
  }

  private rebuildGpuScene(lodLevel: GeometryLodLevel = this.activeLodLevel): void {
    const t0 = performance.now();
    this.disposeGpuTextures();
    const packed = buildPackedSceneForPathTracer(
      this.snapshot,
      this.assetRegistry,
      this.primitiveCache,
      {
        textureRegistry: this.textureRegistry,
        lodLevel,
        blasCache: this.blasCache,
      },
    );
    this.lastBvhDurationMs = Math.round((performance.now() - t0) * 10) / 10;
    this.packedScene = packed;

    this.bvhNodesTex = this.makeFloatTex(
      packed.gpuBvh.bvhNodesData,
      packed.gpuBvh.bvhNodesWidth,
      packed.gpuBvh.bvhNodesHeight,
    );
    this.triTex = this.makeFloatTex(
      packed.gpuBvh.triData,
      packed.gpuBvh.triWidth,
      packed.gpuBvh.triHeight,
    );
    this.instanceTex = this.makeFloatTex(
      packed.gpuBvh.instanceData,
      packed.gpuBvh.instanceWidth,
      packed.gpuBvh.instanceHeight,
    );
    this.materialTex = this.makeFloatTex(
      packed.materialsData,
      packed.materialsWidth,
      packed.materialsHeight,
    );
    this.lightTex = this.makeFloatTex(packed.lightsData, 16 * 6, 1);
    this.emissiveTriTex = this.makeFloatTex(
      packed.emissiveTriData,
      packed.emissiveTriWidth,
      packed.emissiveTriHeight,
    );

    const texArr = new THREE.DataArrayTexture(
      packed.texArrayData,
      packed.texLayerSize,
      packed.texLayerSize,
      packed.texLayerCount,
    );
    texArr.format = THREE.RGBAFormat;
    texArr.type = THREE.UnsignedByteType;
    texArr.wrapS = THREE.RepeatWrapping;
    texArr.wrapT = THREE.RepeatWrapping;
    texArr.minFilter = THREE.LinearMipmapLinearFilter;
    texArr.magFilter = THREE.LinearFilter;
    texArr.generateMipmaps = true;
    texArr.flipY = false;
    texArr.needsUpdate = true;
    this.texArray = texArr;

    if (this.ptMaterial) {
      this.bindSceneUniforms(this.ptMaterial);
    }

    this.profiler?.recordEventMetric({ bvhBuildOrRefitMs: this.lastBvhDurationMs });
  }

  private uploadTransformedBvhToGpu(nodesReallocated: boolean, instancesReallocated: boolean): void {
    const packed = this.packedScene;
    if (!packed || !this.ptMaterial) return;

    if (!this.bvhNodesTex || nodesReallocated) {
      this.bvhNodesTex?.dispose();
      this.bvhNodesTex = this.makeFloatTex(
        packed.gpuBvh.bvhNodesData,
        packed.gpuBvh.bvhNodesWidth,
        packed.gpuBvh.bvhNodesHeight,
      );
      this.ptMaterial.uniforms.uBvhNodesTex.value = this.bvhNodesTex;
    } else {
      this.bvhNodesTex.image.data = packed.gpuBvh.bvhNodesData;
      this.bvhNodesTex.needsUpdate = true;
    }

    if (!this.instanceTex || instancesReallocated) {
      this.instanceTex?.dispose();
      this.instanceTex = this.makeFloatTex(
        packed.gpuBvh.instanceData,
        packed.gpuBvh.instanceWidth,
        packed.gpuBvh.instanceHeight,
      );
      this.ptMaterial.uniforms.uInstanceTex.value = this.instanceTex;
    } else {
      this.instanceTex.image.data = packed.gpuBvh.instanceData;
      this.instanceTex.needsUpdate = true;
    }

    this.uploadLightsToGpu();
    this.uploadEmissiveTrisToGpu();
    this.ptMaterial.uniforms.uBvhNodesWidth.value = packed.gpuBvh.bvhNodesWidth;
    this.ptMaterial.uniforms.uInstanceWidth.value = packed.gpuBvh.instanceWidth;
    this.ptMaterial.uniforms.uInstanceCount.value = packed.gpuBvh.instanceCount;
  }

  private uploadMaterialAndAtlasToGpu(): void {
    const packed = this.packedScene;
    if (!packed || !this.ptMaterial) return;

    if (
      !this.materialTex ||
      this.materialTex.image.width !== packed.materialsWidth ||
      this.materialTex.image.height !== packed.materialsHeight
    ) {
      this.materialTex?.dispose();
      this.materialTex = this.makeFloatTex(
        packed.materialsData,
        packed.materialsWidth,
        packed.materialsHeight,
      );
      this.ptMaterial.uniforms.uMaterialTex.value = this.materialTex;
    } else {
      this.materialTex.image.data = packed.materialsData;
      this.materialTex.needsUpdate = true;
    }
    this.ptMaterial.uniforms.uMaterialWidth.value = packed.materialsWidth;

    if (
      !this.texArray ||
      this.texArray.image.width !== packed.texLayerSize ||
      this.texArray.image.depth !== packed.texLayerCount
    ) {
      this.texArray?.dispose();
      const texArr = new THREE.DataArrayTexture(
        packed.texArrayData,
        packed.texLayerSize,
        packed.texLayerSize,
        packed.texLayerCount,
      );
      texArr.format = THREE.RGBAFormat;
      texArr.type = THREE.UnsignedByteType;
      texArr.wrapS = THREE.RepeatWrapping;
      texArr.wrapT = THREE.RepeatWrapping;
      texArr.minFilter = THREE.LinearMipmapLinearFilter;
      texArr.magFilter = THREE.LinearFilter;
      texArr.generateMipmaps = true;
      texArr.flipY = false;
      texArr.needsUpdate = true;
      this.texArray = texArr;
      this.ptMaterial.uniforms.uTexArray.value = texArr;
    } else {
      this.texArray.image.data = packed.texArrayData;
      this.texArray.needsUpdate = true;
    }
    this.ptMaterial.uniforms.uTexLayerSize.value = packed.texLayerSize;
    this.ptMaterial.uniforms.uTexLayerCount.value = packed.texLayerCount;
  }

  private uploadLightsToGpu(): void {
    const packed = this.packedScene;
    if (!packed || !this.ptMaterial) return;
    if (!this.lightTex) {
      this.lightTex = this.makeFloatTex(packed.lightsData, 16 * 6, 1);
      this.ptMaterial.uniforms.uLightTex.value = this.lightTex;
    } else {
      this.lightTex.image.data = packed.lightsData;
      this.lightTex.needsUpdate = true;
    }
    this.ptMaterial.uniforms.uLightCount.value = packed.lightCount;
  }

  private uploadEmissiveTrisToGpu(): void {
    const packed = this.packedScene;
    if (!packed || !this.ptMaterial) return;
    if (
      !this.emissiveTriTex ||
      this.emissiveTriTex.image.width !== packed.emissiveTriWidth ||
      this.emissiveTriTex.image.height !== packed.emissiveTriHeight
    ) {
      this.emissiveTriTex?.dispose();
      this.emissiveTriTex = this.makeFloatTex(
        packed.emissiveTriData,
        packed.emissiveTriWidth,
        packed.emissiveTriHeight,
      );
      this.ptMaterial.uniforms.uEmissiveTriTex.value = this.emissiveTriTex;
    } else {
      this.emissiveTriTex.image.data = packed.emissiveTriData;
      this.emissiveTriTex.needsUpdate = true;
    }
    this.ptMaterial.uniforms.uEmissiveTriWidth.value = packed.emissiveTriWidth;
    this.ptMaterial.uniforms.uEmissiveTriCount.value = packed.emissiveTriCount;
    this.ptMaterial.uniforms.uEmissiveTotalPower.value = packed.emissiveTotalPower;
  }

  private bindSceneUniforms(mat: THREE.ShaderMaterial): void {
    const packed = this.packedScene;
    if (!packed) return;
    mat.uniforms.uBvhNodesTex.value = this.bvhNodesTex;
    mat.uniforms.uTriTex.value = this.triTex;
    mat.uniforms.uInstanceTex.value = this.instanceTex;
    mat.uniforms.uMaterialTex.value = this.materialTex;
    mat.uniforms.uLightTex.value = this.lightTex;
    mat.uniforms.uEmissiveTriTex.value = this.emissiveTriTex;
    mat.uniforms.uTexArray.value = this.texArray;
    mat.uniforms.uTexLayerSize.value = packed.texLayerSize;
    mat.uniforms.uTexLayerCount.value = packed.texLayerCount;
    mat.uniforms.uBvhNodesWidth.value = packed.gpuBvh.bvhNodesWidth;
    mat.uniforms.uTriWidth.value = packed.gpuBvh.triWidth;
    mat.uniforms.uInstanceWidth.value = packed.gpuBvh.instanceWidth;
    mat.uniforms.uMaterialWidth.value = packed.materialsWidth;
    mat.uniforms.uEmissiveTriWidth.value = packed.emissiveTriWidth;
    mat.uniforms.uInstanceCount.value = packed.gpuBvh.instanceCount;
    mat.uniforms.uLightCount.value = packed.lightCount;
    mat.uniforms.uEmissiveTriCount.value = packed.emissiveTriCount;
    mat.uniforms.uEmissiveTotalPower.value = packed.emissiveTotalPower;
  }

  private disposeGpuTextures(): void {
    this.bvhNodesTex?.dispose();
    this.triTex?.dispose();
    this.instanceTex?.dispose();
    this.materialTex?.dispose();
    this.lightTex?.dispose();
    this.emissiveTriTex?.dispose();
    this.texArray?.dispose();
    this.bvhNodesTex = null;
    this.triTex = null;
    this.instanceTex = null;
    this.materialTex = null;
    this.lightTex = null;
    this.emissiveTriTex = null;
    this.texArray = null;
  }

  private traceSingleSampleIntoAccum(sampleIdx: number): void {
    if (!this.renderer || !this.ptMaterial || !this.accumTargets || !this.quadMesh) return;

    const readRt = this.accumTargets[1 - this.accumWriteIdx];
    const writeRt = this.accumTargets[this.accumWriteIdx];
    const pose = this.cameraController.getPose();
    const fovRad = THREE.MathUtils.degToRad(this.ptCamera?.fov ?? this.viewportSettings.fov);
    const w = this.worldSettings;
    const atmo = computeAtmosphereState(w, 0);

    const uploadedAsset =
      w.environmentMode === 'hdri' && w.uploadedHdriId
        ? this.worldEnvRegistry?.get(w.uploadedHdriId) ?? null
        : null;

    this.quadMesh.material = this.ptMaterial;
    const u = this.ptMaterial.uniforms;
    u.uPrevAccumTex.value = readRt.texture;
    u.uResolution.value.set(this.accumSize.width, this.accumSize.height);
    u.uTileOrigin.value.set(0, 0);
    u.uSampleIndex.value = sampleIdx;
    u.uAccumReset.value = sampleIdx === 0 ? 1 : 0;
    u.uOutputSumMode.value = 0;
    const debugIdx = Math.max(
      0,
      MATERIAL_DEBUG_MODES.indexOf(this.renderSettings.materialDebugMode),
    );
    u.uDebugMode.value = debugIdx;
    u.uMaxBounces.value = debugIdx > 0 ? 1 : this.isInteracting ? 2 : 4;
    u.uCamPos.value.set(pose.position.x, pose.position.y, pose.position.z);
    u.uCamForward.value.set(pose.forward.x, pose.forward.y, pose.forward.z);
    u.uCamRight.value.set(pose.right.x, pose.right.y, pose.right.z);
    u.uCamUp.value.set(pose.up.x, pose.up.y, pose.up.z);
    u.uTanHalfFov.value = Math.tan(fovRad * 0.5);
    u.uAspect.value = this.viewportSize.width / Math.max(this.viewportSize.height, 1);
    u.uDofEnabled.value =
      debugIdx === 0 && this.renderSettings.dofEnabled && !this.isInteracting ? 1 : 0;
    u.uDofFocus.value = this.renderSettings.dofFocusDistance;
    u.uDofAperture.value = this.renderSettings.dofAperture * 2.5;
    const texEnvScale =
      this.renderSettings.textureQuality === 'low'
        ? 0.72
        : this.renderSettings.textureQuality === 'medium'
          ? 0.9
          : 1.0;
    u.uEnvIntensity.value = w.environmentIntensity * texEnvScale;

    u.uWorldEnvMode.value = uploadedAsset ? 1 : 0;
    u.uWorldEnvTex.value = uploadedAsset
      ? ensureThreeEquirectTexture(uploadedAsset)
      : this.emptyEnvTex;
    if (uploadedAsset) {
      const cdfTex = ensureThreeEquirectCdfTexture(uploadedAsset);
      const cdfData = uploadedAsset.envCdfData;
      u.uWorldEnvCdfTex.value = cdfTex;
      u.uWorldEnvCdfValid.value = 1;
      u.uWorldEnvCdfSize.value.set(cdfData?.width ?? 128, cdfData?.height ?? 64);
    } else {
      u.uWorldEnvCdfTex.value = this.emptyEnvTex;
      u.uWorldEnvCdfValid.value = 0;
      u.uWorldEnvCdfSize.value.set(128, 64);
    }
    const bgState = resolveUnifiedBackgroundState(w);
    const hasUserLights = this.snapshot.nodes.some((n) => n.visible && isLightNodeType(n.type));
    const fillBalance = computeUnifiedStudioFillBalance(
      hasUserLights,
      bgState.envLightingEnabled,
      Boolean(uploadedAsset),
    );
    u.uWorldEnvRotation.value = THREE.MathUtils.degToRad(w.hdriRotation);
    u.uSkyVisible.value = bgState.showProceduralSky ? 1.0 : 0.0;
    u.uEnvLightingEnabled.value = bgState.envLightingEnabled ? 1.0 : 0.0;
    u.uSunDirectScale.value = fillBalance.sunDirectScale;
    u.uBackgroundColor.value.set(...bgState.effectiveLinearRgb);
    u.uZenithColor.value.set(...atmo.zenithColor);
    u.uHorizonColor.value.set(...atmo.horizonColor);
    u.uNadirColor.value.set(...atmo.nadirColor);
    u.uSunDir.value.set(...atmo.sunDirection);
    u.uSunColor.value.set(...atmo.sunColor);
    u.uSunIntensity.value = atmo.sunIntensity;
    u.uSunElevation.value = atmo.sunElevationDeg;
    u.uMoonDir.value.set(...atmo.moonDirection);
    u.uMoonColor.value.set(...atmo.moonColor);
    u.uMoonIntensity.value = atmo.moonIntensity;
    u.uStarVisibility.value = atmo.starVisibility;
    u.uStarDensity.value = w.starDensity;
    u.uDayFactor.value = atmo.dayFactor;
    u.uTwilightFactor.value = atmo.twilightFactor;
    u.uCloudsEnabled.value = w.cloudsEnabled ? 1.0 : 0.0;
    u.uCloudDensity.value = w.cloudDensity;
    u.uCloudCoverage.value = w.cloudCoverage;
    u.uCloudAltitude.value = w.cloudAltitude;
    u.uCloudOffset.value = atmo.cloudOffset;
    u.uCloudTint.value.set(...atmo.cloudTint);
    u.uCloudAtten.value = atmo.cloudAttenuation;
    u.uFogEnabled.value = atmo.fogEnabled ? 1.0 : 0.0;
    u.uFogColor.value.set(...atmo.fogColor);
    u.uFogDensity.value = atmo.fogDensity;
    u.uFogStart.value = atmo.fogStart;
    u.uFogEnd.value = atmo.fogEnd;
    u.uHeightFog.value = atmo.heightFog;

    this.renderer.setRenderTarget(writeRt);
    this.renderer.setViewport(0, 0, this.accumSize.width, this.accumSize.height);
    this.renderer.render(this.quadScene, this.quadCamera);
    this.renderer.setRenderTarget(null);

    this.accumWriteIdx = 1 - this.accumWriteIdx;
  }

  private presentDisplayAndOverlay(): void {
    if (
      !this.renderer ||
      !this.displayMaterial ||
      !this.accumTargets ||
      !this.quadMesh ||
      !this.overlayScene ||
      !this.ptCamera
    ) {
      return;
    }

    const latestRt = this.accumTargets[1 - this.accumWriteIdx];
    const effectiveExposure = this.renderSettings.exposure * this.worldSettings.worldExposure;
    const debugIdx = Math.max(
      0,
      MATERIAL_DEBUG_MODES.indexOf(this.renderSettings.materialDebugMode),
    );
    const bloomActive =
      debugIdx === 0 &&
      this.renderSettings.bloomEnabled &&
      !this.renderSettings.performanceMode &&
      this.renderSettings.bloomIntensity > 0.001 &&
      this.bloomMipTargets.length >= 5 &&
      this.bloomUpTargets.length >= 4 &&
      Boolean(this.bloomPrefilterMaterial) &&
      Boolean(this.bloomDownsampleMaterial) &&
      Boolean(this.bloomUpsampleMaterial);

    if (
      bloomActive &&
      this.bloomPrefilterMaterial &&
      this.bloomDownsampleMaterial &&
      this.bloomUpsampleMaterial
    ) {
      // 1. Mip 0: Karis-weighted bright-pass HDR threshold extract
      const mip0 = this.bloomMipTargets[0];
      this.quadMesh.material = this.bloomPrefilterMaterial;
      this.bloomPrefilterMaterial.uniforms.uAccumTex.value = latestRt.texture;
      this.bloomPrefilterMaterial.uniforms.uTexelSize.value.set(
        1 / Math.max(this.accumSize.width, 1),
        1 / Math.max(this.accumSize.height, 1),
      );
      this.bloomPrefilterMaterial.uniforms.uExposure.value = effectiveExposure;
      this.bloomPrefilterMaterial.uniforms.uBloomThreshold.value =
        this.renderSettings.bloomThreshold;
      this.renderer.setRenderTarget(mip0);
      this.renderer.setViewport(0, 0, mip0.width, mip0.height);
      this.renderer.render(this.quadScene, this.quadCamera);

      // 2. Progressive 13-tap Downsample chain (Mip 1..4)
      this.quadMesh.material = this.bloomDownsampleMaterial;
      for (let i = 1; i < 5; i++) {
        const src = this.bloomMipTargets[i - 1];
        const dst = this.bloomMipTargets[i];
        this.bloomDownsampleMaterial.uniforms.uSourceTex.value = src.texture;
        this.bloomDownsampleMaterial.uniforms.uTexelSize.value.set(
          1 / Math.max(src.width, 1),
          1 / Math.max(src.height, 1),
        );
        this.renderer.setRenderTarget(dst);
        this.renderer.setViewport(0, 0, dst.width, dst.height);
        this.renderer.render(this.quadScene, this.quadCamera);
      }

      // 3. Progressive 3x3 Tent Upsample chain (U3..U0) for wide smooth UnrealBloom halo
      this.quadMesh.material = this.bloomUpsampleMaterial;
      this.bloomUpsampleMaterial.uniforms.uBloomRadius.value = this.renderSettings.bloomRadius;
      this.bloomUpsampleMaterial.uniforms.uMipWeight.value =
        0.78 + Math.min(1, Math.max(0, this.renderSettings.bloomRadius)) * 0.45;
      for (let i = 3; i >= 0; i--) {
        const src = i === 3 ? this.bloomMipTargets[4] : this.bloomUpTargets[i + 1];
        const higher = this.bloomMipTargets[i];
        const dst = this.bloomUpTargets[i];
        this.bloomUpsampleMaterial.uniforms.uSourceTex.value = src.texture;
        this.bloomUpsampleMaterial.uniforms.uHigherMipTex.value = higher.texture;
        this.bloomUpsampleMaterial.uniforms.uTexelSize.value.set(
          1 / Math.max(src.width, 1),
          1 / Math.max(src.height, 1),
        );
        this.renderer.setRenderTarget(dst);
        this.renderer.setViewport(0, 0, dst.width, dst.height);
        this.renderer.render(this.quadScene, this.quadCamera);
      }

      this.renderer.setRenderTarget(null);
    }

    // 4. Composite Denoised Path-Traced HDR + Multi-Mip Bloom onto Canvas
    this.quadMesh.material = this.displayMaterial;
    this.displayMaterial.uniforms.uAccumTex.value = latestRt.texture;
    this.displayMaterial.uniforms.uBloomTex.value =
      bloomActive && this.bloomUpTargets[0] ? this.bloomUpTargets[0].texture : this.emptyEnvTex;
    this.displayMaterial.uniforms.uTexelSize.value.set(
      1 / Math.max(this.accumSize.width, 1),
      1 / Math.max(this.accumSize.height, 1),
    );
    this.displayMaterial.uniforms.uSampleCount.value = Math.max(1, this.sampleIndex);
    this.displayMaterial.uniforms.uDenoiseStrength.value =
      debugIdx > 0 ? 0.0 : this.isInteracting ? 0.95 : 0.85;
    this.displayMaterial.uniforms.uExposure.value = effectiveExposure;
    this.displayMaterial.uniforms.uContrast.value = this.renderSettings.contrast;
    this.displayMaterial.uniforms.uGamma.value = this.renderSettings.gamma;
    this.displayMaterial.uniforms.uToneMappingMode.value =
      this.renderSettings.renderQuality === 'draft'
        ? 0
        : this.renderSettings.renderQuality === 'standard'
          ? 1
          : 2;
    this.displayMaterial.uniforms.uBypassToneMap.value = debugIdx > 0 ? 1 : 0;
    this.displayMaterial.uniforms.uBloomEnabled.value = bloomActive ? 1.0 : 0.0;
    this.displayMaterial.uniforms.uBloomIntensity.value = this.renderSettings.bloomIntensity;

    this.renderer.setRenderTarget(null);
    this.renderer.setViewport(0, 0, this.viewportSize.width, this.viewportSize.height);
    this.renderer.clear(true, true, true);
    this.renderer.render(this.quadScene, this.quadCamera);

    // 5. Render Yellow (#FACC15) Silhouette Contour Outline if selected
    if (
      this.snapshot.selectedId &&
      this.outlineGroup.children.length > 0 &&
      this.outlineMaskTarget &&
      this.outlineCompositeMaterial
    ) {
      this.renderer.setRenderTarget(this.outlineMaskTarget);
      this.renderer.setViewport(
        0,
        0,
        this.outlineMaskTarget.width,
        this.outlineMaskTarget.height,
      );
      this.renderer.setClearColor(0x000000, 0);
      this.renderer.clear(true, true, false);
      this.renderer.render(this.outlineScene, this.ptCamera);
      this.renderer.setRenderTarget(null);

      this.quadMesh.material = this.outlineCompositeMaterial;
      this.outlineCompositeMaterial.uniforms.uMaskTex.value = this.outlineMaskTarget.texture;
      this.outlineCompositeMaterial.uniforms.uTexelSize.value.set(
        1 / Math.max(this.outlineMaskTarget.width, 1),
        1 / Math.max(this.outlineMaskTarget.height, 1),
      );
      this.renderer.setViewport(0, 0, this.viewportSize.width, this.viewportSize.height);
      this.renderer.render(this.quadScene, this.quadCamera);
    }

    this.renderer.clearDepth();
    this.renderer.render(this.overlayScene, this.ptCamera);
    const dom = this.renderer.domElement;
    dom.dataset.renderedDebugMode = this.renderSettings.materialDebugMode;
    dom.dataset.renderFrameSeq = String(Number(dom.dataset.renderFrameSeq || '0') + 1);
  }

  private rebuildOverlayScene(snapshot: SceneSnapshot): void {
    this.disposeOverlayObjects();
    const shared = this.overlayShared!;
    const worldMatrices = computeNodeWorldMatrices(snapshot.nodes);
    const posTmp = new THREE.Vector3();
    const quatTmp = new THREE.Quaternion();
    const scaleTmp = new THREE.Vector3();

    for (const node of snapshot.nodes) {
      let proxyObj: THREE.Object3D | null = null;

      if (isLightNodeType(node.type)) {
        const g = new THREE.Group();
        const col = node.light?.color ?? '#FDE047';
        const marker = new THREE.Mesh(
          shared.lightOcta,
          new THREE.MeshBasicMaterial({ color: col, wireframe: true }),
        );
        marker.userData.nodeId = node.id;
        marker.userData.sharedGeo = true;
        g.add(marker);
        proxyObj = g;
      } else if (node.type === 'camera') {
        const g = new THREE.Group();
        const camBox = new THREE.Mesh(
          shared.camBox,
          new THREE.MeshBasicMaterial({ color: '#38BDF8', wireframe: true }),
        );
        camBox.userData.nodeId = node.id;
        camBox.userData.sharedGeo = true;
        g.add(camBox);
        proxyObj = g;
      } else {
        const g = new THREE.Group();
        const box = this.computeOverlayBoundsForNode(node);
        const helperMesh = new THREE.Mesh(shared.anchorBox, shared.hiddenMat);
        helperMesh.scale.set(
          Math.max(box.x, 0.2),
          Math.max(box.y, 0.2),
          Math.max(box.z, 0.2),
        );
        helperMesh.userData.nodeId = node.id;
        helperMesh.userData.sharedGeo = true;
        helperMesh.userData.sharedMat = true;
        g.add(helperMesh);
        proxyObj = g;
      }

      if (!proxyObj) continue;
      proxyObj.name = node.name;
      proxyObj.userData.nodeId = node.id;
      proxyObj.visible = node.visible;
      const worldM = worldMatrices.get(node.id) ?? new THREE.Matrix4();
      worldM.decompose(posTmp, quatTmp, scaleTmp);
      proxyObj.position.copy(posTmp);
      proxyObj.quaternion.copy(quatTmp);
      proxyObj.scale.copy(scaleTmp);

      this.overlayRoot.add(proxyObj);
      this.overlayObjects.set(node.id, proxyObj);
    }
  }

  private syncOverlayTransformsInPlace(): void {
    const worldMatrices = computeNodeWorldMatrices(this.snapshot.nodes);
    const posTmp = new THREE.Vector3();
    const quatTmp = new THREE.Quaternion();
    const scaleTmp = new THREE.Vector3();

    for (const node of this.snapshot.nodes) {
      const obj = this.overlayObjects.get(node.id);
      if (!obj) continue;
      obj.visible = node.visible;
      const worldM = worldMatrices.get(node.id);
      if (worldM) {
        worldM.decompose(posTmp, quatTmp, scaleTmp);
        obj.position.copy(posTmp);
        obj.quaternion.copy(quatTmp);
        obj.scale.copy(scaleTmp);
      }
    }
  }

  private syncOverlayLightColors(node: SceneNode): void {
    if (!node.light) return;
    const obj = this.overlayObjects.get(node.id);
    if (!obj) return;
    obj.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const m = (child as THREE.Mesh).material as THREE.MeshBasicMaterial;
        if (m && m.color) {
          m.color.set(node.light!.color);
        }
      }
    });
  }

  private computeOverlayBoundsForNode(node: SceneNode): THREE.Vector3 {
    if (node.type === 'model' && node.modelAsset && this.assetRegistry) {
      const asset = this.assetRegistry.get(node.modelAsset.assetId);
      if (asset) {
        const b = new THREE.Box3().setFromObject(asset.rootObject);
        const s = new THREE.Vector3();
        b.getSize(s);
        return s;
      }
    }
    if (node.type === 'plane') return new THREE.Vector3(1, 0.05, 1);
    return new THREE.Vector3(1, 1, 1);
  }

  private disposeOverlayObjects(): void {
    this.transformControls?.detach();
    for (const obj of this.overlayObjects.values()) {
      obj.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) {
          const m = child as THREE.Mesh;
          if (!child.userData.sharedGeo) {
            m.geometry?.dispose();
          }
          if (!child.userData.sharedMat) {
            if (Array.isArray(m.material)) {
              m.material.forEach((mt) => mt.dispose());
            } else {
              m.material?.dispose();
            }
          }
        }
      });
    }
    this.overlayObjects.clear();
    this.overlayRoot.clear();
  }

  private updateSelectionHelper(): void {
    this.outlineGroup.clear();
    const selectedId = this.snapshot.selectedId;
    if (!selectedId) return;

    const node = this.snapshot.nodes.find((n) => n.id === selectedId);
    const ovObj = this.overlayObjects.get(selectedId);
    if (!node || !node.visible || !ovObj || !ovObj.visible) return;

    this.outlineGroup.position.copy(ovObj.position);
    this.outlineGroup.quaternion.copy(ovObj.quaternion);
    this.outlineGroup.scale.copy(ovObj.scale);

    const subIdx = this.snapshot.selectedSubmeshIndex ?? null;

    if (
      node.type === 'box' ||
      node.type === 'sphere' ||
      node.type === 'cylinder' ||
      node.type === 'cone' ||
      node.type === 'torus' ||
      node.type === 'plane'
    ) {
      const m = new THREE.Mesh(this.primitiveCache.get(node.type), this.outlineMaskMaterial);
      this.outlineGroup.add(m);
      return;
    }

    if (node.type === 'model' && node.modelAsset && this.assetRegistry) {
      const asset = this.assetRegistry.get(node.modelAsset.assetId);
      if (asset) {
        asset.parts.forEach((part, idx) => {
          if (subIdx !== null && idx !== subIdx) return;
          const m = new THREE.Mesh(part.geometry, this.outlineMaskMaterial);
          const localMat = new THREE.Matrix4().fromArray(part.localMatrix);
          m.applyMatrix4(localMat);
          this.outlineGroup.add(m);
        });
      }
    }
  }

  private applyCameraPose(): void {
    if (!this.ptCamera) return;
    const pose = this.cameraController.getPose();
    this.ptCamera.position.set(pose.position.x, pose.position.y, pose.position.z);
    this.ptCamera.quaternion.set(
      pose.orientation.x,
      pose.orientation.y,
      pose.orientation.z,
      pose.orientation.w,
    );
    this.ptCamera.up.set(pose.up.x, pose.up.y, pose.up.z);
    this.ptCamera.updateMatrixWorld();

    if (this.renderer) {
      const dom = this.renderer.domElement;
      dom.dataset.cameraMode = pose.mode;
      dom.dataset.cameraPitchDeg = String(Math.round((pose.pitch * 180) / Math.PI));
      dom.dataset.cameraYawDeg = String(Math.round((pose.yaw * 180) / Math.PI));
    }
  }

  private applyRenderSettingsAttributes(): void {
    if (!this.renderer) return;
    const dom = this.renderer.domElement;
    const s = this.renderSettings;
    dom.dataset.renderScale = String(s.renderScale);
    dom.dataset.exposure = String(s.exposure);
    dom.dataset.gamma = String(s.gamma);
    dom.dataset.contrast = String(s.contrast);
    dom.dataset.debugMode = s.materialDebugMode;
  }

  private pushProfilerMetrics(frameMs: number, targetSamples: number): void {
    if (!this.profiler || !this.renderer) return;
    const info = this.renderer.info;
    const tris = this.packedScene?.gpuBvh.totalInstancedTriangles ?? 0;
    const origTris = this.packedScene?.originalTriangleCount ?? tris;
    const gpuBytes = this.packedScene?.totalMemoryBytes ?? 0;

    this.profiler.recordFrameRendered(frameMs, {
      objectCount: this.snapshot.nodes.length,
      triangleCount: tris,
      originalTriangleCount: Math.max(origTris, tris),
      drawCalls: info.render.calls,
      gpuGeometryCount: info.memory.geometries,
      gpuTextureCount: info.memory.textures,
      gpuEstimatedBytes: gpuBytes,
      bvhBuildOrRefitMs: this.lastBvhDurationMs,
      activeEngineId: this.descriptor.id,
      activeLodLabel: lodToLabel(this.activeLodLevel, this.hasSimplifiableGeometry),
      ptSamples: this.sampleIndex,
      ptTargetSamples: targetSamples,
    });
  }

  private emitStatus(
    targetSamples: number,
    overrideMode?: PathTracerStatus['mode'],
    overrideSamples?: number,
  ): void {
    const mode: PathTracerStatus['mode'] =
      overrideMode ??
      (this.isInteracting
        ? 'interactive'
        : this.sampleIndex < targetSamples
          ? 'converging'
          : 'idle');
    const samples = overrideSamples ?? this.sampleIndex;
    const scale = this.getEffectiveResolutionScale();
    const lodLabel = lodToLabel(this.activeLodLevel, this.hasSimplifiableGeometry);
    const triCount = this.packedScene?.gpuBvh.totalInstancedTriangles ?? 0;
    const origTris = this.packedScene?.originalTriangleCount ?? triCount;

    if (this.renderer) {
      const dom = this.renderer.domElement;
      dom.dataset.ptMode = mode;
      dom.dataset.ptSamples = String(samples);
      dom.dataset.ptSampleCap = String(targetSamples);
      dom.dataset.ptScale = scale.toFixed(2);
      dom.dataset.ptLod = String(this.activeLodLevel);
    }

    this.callbacks?.onPathTracerStatus?.({
      mode,
      samples,
      targetSamples,
      sampleCap: targetSamples,
      resolutionScale: scale,
      triangleCount: triCount,
      originalTriangleCount: origTris,
      lodLevel: this.activeLodLevel,
      lodLabel,
      bvhMemoryBytes: this.packedScene?.gpuBvh.estimatedGpuBytes ?? 0,
    });
  }

  private extractTransform(obj: THREE.Object3D): TransformData {
    return {
      position: {
        x: round3(obj.position.x),
        y: round3(obj.position.y),
        z: round3(obj.position.z),
      },
      rotation: {
        x: round3(THREE.MathUtils.radToDeg(obj.rotation.x)),
        y: round3(THREE.MathUtils.radToDeg(obj.rotation.y)),
        z: round3(THREE.MathUtils.radToDeg(obj.rotation.z)),
      },
      scale: {
        x: round3(obj.scale.x),
        y: round3(obj.scale.y),
        z: round3(obj.scale.z),
      },
    };
  }

  private pickAtPointer(event: PointerEvent): void {
    if (!this.renderer || !this.ptCamera) return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointerVec.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerVec.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;

    this.raycaster.setFromCamera(this.pointerVec, this.ptCamera);
    const ray = this.raycaster.ray;

    let bestT = Infinity;
    let pickedNodeId: string | null = null;
    let pickedSubmeshIdx: number | null = null;
    if (this.packedScene) {
      const hit = intersectRayTLAS(
        this.packedScene.bvh,
        [ray.origin.x, ray.origin.y, ray.origin.z],
        [ray.direction.x, ray.direction.y, ray.direction.z],
      );
      if (hit) {
        bestT = hit.t;
        const inst = this.packedScene.bvh.instances.find(
          (i) => i.instanceIndex === hit.instanceIndex,
        );
        pickedNodeId = inst?.nodeId ?? null;
        pickedSubmeshIdx = inst && inst.submeshIndex >= 0 ? inst.submeshIndex : null;
      }
    }

    const lightOrCamProxies: THREE.Object3D[] = [];
    for (const node of this.snapshot.nodes) {
      if (node.visible && (isLightNodeType(node.type) || node.type === 'camera')) {
        const obj = this.overlayObjects.get(node.id);
        if (obj) lightOrCamProxies.push(obj);
      }
    }
    if (lightOrCamProxies.length > 0) {
      const hits = this.raycaster.intersectObjects(lightOrCamProxies, true);
      if (hits.length > 0 && hits[0].distance < bestT) {
        let curr: THREE.Object3D | null = hits[0].object;
        while (curr && !curr.userData.nodeId) curr = curr.parent;
        if (curr?.userData.nodeId) {
          pickedNodeId = String(curr.userData.nodeId);
          pickedSubmeshIdx = null;
        }
      }
    }

    const now = performance.now();
    const isDoubleTap =
      pickedNodeId !== null &&
      pickedNodeId === this.lastTapNodeId &&
      now - this.lastTapTime <= 380;

    this.lastTapTime = now;
    this.lastTapNodeId = pickedNodeId;

    if (isDoubleTap && pickedNodeId && pickedSubmeshIdx !== null) {
      const node = this.snapshot.nodes.find((n) => n.id === pickedNodeId);
      if (node?.type === 'model' && (node.modelAsset?.meshCount ?? 0) > 1) {
        this.callbacks?.onNodeSelected(pickedNodeId, pickedSubmeshIdx);
        return;
      }
    }

    this.callbacks?.onNodeSelected(pickedNodeId, null);
  }

  private afterDraw(cb: () => void): void {
    if (!this.renderer) {
      cb();
      return;
    }
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (!gl || typeof gl.fenceSync !== 'function') {
      this.frameId = window.setTimeout(cb, 65);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) return;
      const state = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 45);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}
