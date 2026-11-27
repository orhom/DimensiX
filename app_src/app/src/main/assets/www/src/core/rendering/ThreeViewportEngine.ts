import * as THREE from 'three';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { OutlinePass } from 'three/addons/postprocessing/OutlinePass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { BokehPass } from 'three/addons/postprocessing/BokehPass.js';
import { SSAOPass } from 'three/addons/postprocessing/SSAOPass.js';
import { AfterimagePass } from 'three/addons/postprocessing/AfterimagePass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { FXAAShader } from 'three/addons/shaders/FXAAShader.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

import type { ModelAssetRegistry } from '../assets/ModelAssetRegistry';
import type { ImportedAsset } from '../assets/ModelAssetTypes';
import type { PbrTextureRegistry } from '../assets/PbrTextureRegistry';
import { CameraController, type CameraMode } from '../camera/CameraController';
import { countGeometryTriangles, ensureGeometryUv2 } from '../geometry/MeshLodSystem';
import type { PerformanceProfiler } from '../profiling/PerformanceProfiler';
import { computeAtmosphereState } from '../world/WorldAtmosphereSystem';
import {
  ensureThreeEquirectTexture,
  getOrGenerateSkyPanorama,
  type WorldEnvironmentRegistry,
} from '../world/WorldEnvironmentLibrary';
import { DEFAULT_WORLD_SETTINGS, type WorldSettings } from '../world/WorldSettings';
import type {
  CameraPoseState,
  CameraPreset,
  EngineMemoryStats,
  ExportImageOptions,
  IRenderEngine,
  RenderEngineDescriptor,
  SceneUpdateHint,
  TransformMode,
  ViewportCallbacks,
  ViewportSettings,
} from './IRenderEngine';
import {
  planExportMemoryBudget,
  probeDeviceGraphicsCapabilities,
} from './MemoryBudget';
import {
  DEFAULT_RENDER_SETTINGS,
  MATERIAL_DEBUG_MODES,
  type RenderSettings,
} from './RenderSettings';
import { PrimitiveGeometryCache } from './SceneBridge';
import {
  computeUnifiedStudioFillBalance,
  resolveUnifiedBackgroundState,
} from './UnifiedLightingSystem';
import {
  isLightNodeType,
  type MaterialData,
  type NodeType,
  type PbrTextureSlotKey,
  type SceneNode,
  type SceneSnapshot,
  type TransformData,
} from '../scene/SceneNode';

export const THREE_FOUNDATION_DESCRIPTOR: RenderEngineDescriptor = {
  id: 'three-webgl-foundation',
  name: 'Real-Time Renderer',
  version: '3.2.0',
  description:
    'Interactive PBR WebGL engine with 9-map PBR, LOD & InstancedMesh batching, shadows, reflections, and post-processing.',
  capabilities: {
    supportsShadows: true,
    supportsEnvironmentLighting: true,
    supportsTransformGizmo: true,
    supportsPostProcessing: true,
    supportsRayTracing: false,
    supportsSSGI: false,
  },
};

type PrimitiveShapeType = 'box' | 'sphere' | 'cylinder' | 'cone' | 'torus' | 'plane';

function isPrimitiveShapeType(type: NodeType): type is PrimitiveShapeType {
  return (
    type === 'box' ||
    type === 'sphere' ||
    type === 'cylinder' ||
    type === 'cone' ||
    type === 'torus' ||
    type === 'plane'
  );
}

const ColorGradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uContrast: { value: 1.0 },
    uGamma: { value: 2.2 },
    uAoDarken: { value: 0.0 },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float uContrast;
    uniform float uGamma;
    uniform float uAoDarken;
    varying vec2 vUv;
    void main() {
      vec4 tex = texture2D(tDiffuse, vUv);
      vec3 c = (tex.rgb - 0.5) * uContrast + 0.5;
      c = max(c, vec3(0.0));
      float vignette = 1.0 - uAoDarken * smoothstep(0.35, 0.95, distance(vUv, vec2(0.5)));
      c *= vignette;
      c = pow(c, vec3(2.2 / max(uGamma, 0.1)));
      gl_FragColor = vec4(c, tex.a);
    }
  `,
};

const WORLD_SKY_DOME_VERTEX = `
  varying vec3 vWorldDir;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldDir = position;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const WORLD_SKY_DOME_FRAGMENT = `
  uniform int uDxDebugMode;
  uniform float uSkyVisible;
  uniform vec3 uBackgroundColor;
  uniform int uEnvMode;
  uniform sampler2D uEnvMap;
  uniform float uEnvRotation;
  uniform float uEnvIntensity;
  uniform vec3 uZenithColor;
  uniform vec3 uHorizonColor;
  uniform vec3 uNadirColor;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform float uSunElevation;
  uniform vec3 uMoonDir;
  uniform vec3 uMoonColor;
  uniform float uMoonIntensity;
  uniform float uStarVisibility;
  uniform float uStarDensity;
  uniform float uDayFactor;
  uniform float uTwilightFactor;
  uniform float uCloudsEnabled;
  uniform float uCloudDensity;
  uniform float uCloudCoverage;
  uniform float uCloudAltitude;
  uniform float uCloudOffset;
  uniform vec3 uCloudTint;
  uniform float uCloudAtten;
  uniform float uFogEnabled;
  uniform vec3 uFogColor;
  uniform float uFogDensity;
  uniform float uHeightFog;

  varying vec3 vWorldDir;

  float hash3(vec3 p) {
    return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
  }
  float hash2(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }
  float noise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash2(i), hash2(i + vec2(1.0, 0.0)), u.x),
      mix(hash2(i + vec2(0.0, 1.0)), hash2(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }
  float fbm(vec2 p) {
    float s = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      s += a * noise2(p);
      p *= 2.03;
      a *= 0.5;
    }
    return s;
  }

  void main() {
    if (uDxDebugMode > 0) {
      gl_FragColor = vec4(0.04, 0.05, 0.08, 1.0);
      return;
    }
    if (uSkyVisible < 0.5) {
      gl_FragColor = vec4(uBackgroundColor, 1.0);
      return;
    }

    vec3 dir = normalize(vWorldDir);
    vec3 col;

    if (uEnvMode == 1) {
      float c = cos(uEnvRotation);
      float s = sin(uEnvRotation);
      vec3 rDir = vec3(dir.x * c - dir.z * s, dir.y, dir.x * s + dir.z * c);
      float u = fract(atan(rDir.z, rDir.x) / 6.2831853 + 0.5);
      float v = clamp(asin(clamp(rDir.y, -1.0, 1.0)) / 3.14159265 + 0.5, 0.001, 0.999);
      col = texture2D(uEnvMap, vec2(u, v)).rgb * uEnvIntensity;
    } else {
      float elev = clamp(dir.y, -1.0, 1.0);
      if (elev >= 0.0) {
        col = mix(uHorizonColor, uZenithColor, pow(elev, 0.45));
      } else {
        col = mix(uHorizonColor * 0.65, uNadirColor, pow(-elev, 0.55));
      }

      float sunDot = dot(dir, normalize(uSunDir));
      float sunHaloVis = smoothstep(-6.0, 8.0, uSunElevation);
      float sunGlow = pow(max(0.0, sunDot), 10.0) * (0.35 + uTwilightFactor * 0.75);
      col += uSunColor * sunGlow * sunHaloVis;

      if (uSunDir.y > -0.04) {
        float sunDisc = smoothstep(0.9985, 0.9996, sunDot) * smoothstep(-2.0, 4.0, uSunElevation);
        col += uSunColor * sunDisc * (16.0 * uCloudAtten);
      }

      if (uMoonIntensity > 0.01 && uMoonDir.y > -0.02) {
        float moonDot = dot(dir, normalize(uMoonDir));
        float moonDisc = smoothstep(0.9988, 0.9995, moonDot);
        float moonHalo = pow(max(0.0, moonDot), 48.0) * 0.35;
        col += uMoonColor * (moonDisc * 4.2 + moonHalo);
      }

      if (uStarVisibility > 0.01 && dir.y > 0.02) {
        vec3 gridP = floor(dir * 170.0);
        float h = hash3(gridP);
        float thresh = 1.0 - 0.0085 * uStarDensity;
        if (h > thresh) {
          float sb = ((h - thresh) / max(1e-4, 1.0 - thresh)) * 2.8 * uStarVisibility * smoothstep(0.02, 0.25, dir.y);
          col += vec3(0.9, 0.95, 1.1) * sb;
        }
      }

      if (uCloudsEnabled > 0.5 && uCloudDensity > 0.01 && uCloudCoverage > 0.01 && dir.y > 0.01) {
        float altitude = 1.15 + uCloudAltitude * 2.4;
        float invY = altitude / max(0.045, dir.y);
        vec2 cUv = vec2(dir.x * invY * 0.35 + uCloudOffset, dir.z * invY * 0.35 + uCloudOffset * 0.6);
        float n = fbm(cUv);
        float covThresh = 1.0 - uCloudCoverage * 0.85;
        float mask = smoothstep(covThresh - 0.16, covThresh + 0.24, n) * uCloudDensity * smoothstep(0.01, 0.16, dir.y);
        float sunLightMix = 0.55 + 0.45 * max(0.0, sunDot);
        vec3 cloudCol = uCloudTint * sunLightMix * (0.45 + 0.85 * uDayFactor);
        col = mix(col, cloudCol, mask);
      }
      col *= uEnvIntensity;
    }

    if (uFogEnabled > 0.5 && uFogDensity > 0.0001) {
      float horizonBand = exp(-abs(dir.y) * mix(5.0, 14.0, uHeightFog));
      float fogMix = clamp(horizonBand * clamp(uFogDensity * 22.0, 0.0, 0.85), 0.0, 0.85);
      col = mix(col, uFogColor, fogMix);
    }

    gl_FragColor = vec4(col, 1.0);
  }
`;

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

interface OriginalMaterialSnapshot {
  color: number;
  roughness: number;
  metalness: number;
  emissive: number;
  emissiveIntensity: number;
  opacity: number;
  transparent: boolean;
  alphaTest: number;
  side: THREE.Side;
  wireframe: boolean;
  transmission: number;
  ior: number;
  specularIntensity: number;
  specularColor: number;
  normalScaleX: number;
  normalScaleY: number;
  aoMapIntensity: number;
  bumpScale: number;
  displacementScale: number;
  map: THREE.Texture | null;
  normalMap: THREE.Texture | null;
  roughnessMap: THREE.Texture | null;
  metalnessMap: THREE.Texture | null;
  aoMap: THREE.Texture | null;
  bumpMap: THREE.Texture | null;
  displacementMap: THREE.Texture | null;
  alphaMap: THREE.Texture | null;
  emissiveMap: THREE.Texture | null;
  specularIntensityMap: THREE.Texture | null;
  specularColorMap: THREE.Texture | null;
}

interface SharedProxyGeometries {
  bulb: THREE.SphereGeometry;
  cage: THREE.OctahedronGeometry;
  sunCore: THREE.SphereGeometry;
  sunRay: THREE.BufferGeometry;
  spotHousing: THREE.ConeGeometry;
  areaPanel: THREE.PlaneGeometry;
  areaBorder: THREE.EdgesGeometry;
  camBody: THREE.BoxGeometry;
  camLens: THREE.CylinderGeometry;
  camFinder: THREE.BoxGeometry;
  camFrustum: THREE.BufferGeometry;
}

function createSharedProxyGeometries(): SharedProxyGeometries {
  const sunRay = new THREE.BufferGeometry();
  sunRay.setAttribute(
    'position',
    new THREE.BufferAttribute(new Float32Array([0, 0, 0, 0, 0, -0.9]), 3),
  );

  const areaPanel = new THREE.PlaneGeometry(1, 1);
  const areaBorder = new THREE.EdgesGeometry(areaPanel);

  const camFrustum = new THREE.BufferGeometry();
  camFrustum.setAttribute(
    'position',
    new THREE.BufferAttribute(
      new Float32Array([
        0, 0, -0.42, -0.32, 0.2, -0.95,
        0, 0, -0.42, 0.32, 0.2, -0.95,
        0, 0, -0.42, 0.32, -0.2, -0.95,
        0, 0, -0.42, -0.32, -0.2, -0.95,
        -0.32, 0.2, -0.95, 0.32, 0.2, -0.95,
        0.32, 0.2, -0.95, 0.32, -0.2, -0.95,
        0.32, -0.2, -0.95, -0.32, -0.2, -0.95,
        -0.32, -0.2, -0.95, -0.32, 0.2, -0.95,
      ]),
      3,
    ),
  );

  return {
    bulb: new THREE.SphereGeometry(0.11, 12, 8),
    cage: new THREE.OctahedronGeometry(0.24, 0),
    sunCore: new THREE.SphereGeometry(0.16, 12, 8),
    sunRay,
    spotHousing: new THREE.ConeGeometry(0.18, 0.34, 14),
    areaPanel,
    areaBorder,
    camBody: new THREE.BoxGeometry(0.4, 0.26, 0.52),
    camLens: new THREE.CylinderGeometry(0.1, 0.13, 0.22, 16),
    camFinder: new THREE.BoxGeometry(0.16, 0.1, 0.2),
    camFrustum,
  };
}

export class ThreeViewportEngine implements IRenderEngine {
  readonly descriptor = THREE_FOUNDATION_DESCRIPTOR;

  private container: HTMLElement | null = null;
  private callbacks: ViewportCallbacks | null = null;

  private renderer: THREE.WebGLRenderer | null = null;
  private scene: THREE.Scene | null = null;
  private camera: THREE.PerspectiveCamera | null = null;
  private transformControls: TransformControls | null = null;
  private envTexture: THREE.Texture | null = null;
  private pmremGenerator: THREE.PMREMGenerator | null = null;
  private pmremCache = new Map<string, THREE.Texture>();
  private skyDome: THREE.Mesh | null = null;
  private skyDomeMaterial: THREE.ShaderMaterial | null = null;
  private keyLight: THREE.DirectionalLight | null = null;
  private hemiLight: THREE.HemisphereLight | null = null;
  private rimLight: THREE.DirectionalLight | null = null;
  private debugModeUniform = { value: 0 };
  private renderFrameSeq = 0;

  // Post-processing composer & passes (initialized lazily only for enabled effects)
  private composer: EffectComposer | null = null;
  private renderPass: RenderPass | null = null;
  private outlinePass: OutlinePass | null = null;
  private ssaoPass: SSAOPass | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private bokehPass: BokehPass | null = null;
  private afterimagePass: AfterimagePass | null = null;
  private colorGradePass: ShaderPass | null = null;
  private outputPass: OutputPass | null = null;
  private fxaaPass: ShaderPass | null = null;

  private readonly cameraController = new CameraController();
  private readonly primitiveCache = new PrimitiveGeometryCache();
  private proxyGeometries: SharedProxyGeometries | null = null;

  private sceneRoot = new THREE.Group();
  private instancedBatchGroup = new THREE.Group();
  private batchedNodeLookup = new Map<string, { mesh: THREE.InstancedMesh; slot: number }>();
  private lodNodes: THREE.LOD[] = [];

  private gridHelper: THREE.GridHelper | null = null;
  private axesHelper: THREE.AxesHelper | null = null;
  private groundShadowDisc: THREE.Mesh | null = null;

  private objectMap = new Map<string, THREE.Object3D>();
  private assetRegistry: ModelAssetRegistry | null = null;
  private textureRegistry: PbrTextureRegistry | null = null;
  private worldEnvRegistry: WorldEnvironmentRegistry | null = null;
  private profiler: PerformanceProfiler | null = null;
  private maxAnisotropy = 4;

  private snapshot: SceneSnapshot = { nodes: [], selectedId: null, selectedSubmeshIndex: null };
  private renderSettings: RenderSettings = { ...DEFAULT_RENDER_SETTINGS };
  private worldSettings: WorldSettings = { ...DEFAULT_WORLD_SETTINGS };
  private lastPmremKey = '';
  private pmremTimer: number | null = null;
  private lastTapTime = 0;
  private lastTapNodeId: string | null = null;
  private worldAnimTimeSec = 0;
  private lastFrameClockMs = 0;

  private viewportSettings: ViewportSettings = {
    showGrid: true,
    showAxes: true,
    snapToGrid: false,
    fov: 50,
  };
  private isSoftwareGl = false;
  private viewportSize = { width: 1, height: 1 };

  private renderBusy = false;
  private renderDirty = false;
  private paused = false;
  private frameId = 0;
  private lastTransitionTime = 0;
  private disposed = false;

  // Pointer & Multi-Touch state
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
    this.proxyGeometries = createSharedProxyGeometries();
    this.lastFrameClockMs = performance.now();

    const width = Math.max(container.clientWidth, 1);
    const height = Math.max(container.clientHeight, 1);
    this.viewportSize = { width, height };

    try {
      const renderer = new THREE.WebGLRenderer({
        antialias: !this.isSoftwareGl && this.renderSettings.antiAliasing === 'msaa',
        powerPreference: 'high-performance',
      });
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = this.renderSettings.exposure;
      renderer.shadowMap.enabled = !this.isSoftwareGl;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.domElement.style.display = 'block';
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';
      renderer.domElement.style.touchAction = 'none';
      renderer.domElement.setAttribute('data-testid', 'dimensix-viewport-canvas');
      renderer.domElement.setAttribute('data-engine', this.descriptor.id);
      container.appendChild(renderer.domElement);
      this.renderer = renderer;
      this.maxAnisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy?.() || 4);

      RectAreaLightUniformsLib.init();

      const scene = new THREE.Scene();
      const bgHex = 0x0b0e17;
      scene.background = new THREE.Color(bgHex);
      this.scene = scene;

      this.pmremGenerator = new THREE.PMREMGenerator(renderer);
      this.setupSkyDome(scene);

      const camera = new THREE.PerspectiveCamera(this.viewportSettings.fov, width / height, 0.1, 320);
      camera.layers.set(0);
      this.raycaster.layers.set(0);
      this.camera = camera;
      this.applyCameraPose();

      this.setupStudioLighting(scene);
      this.setupStudioFloor(scene);
      scene.add(this.sceneRoot);
      scene.add(this.instancedBatchGroup);

      // TransformControls
      const gizmo = new TransformControls(camera, renderer.domElement);
      gizmo.setSize(0.85);
      scene.add(gizmo.getHelper());
      this.transformControls = gizmo;

      const onDraggingChanged = (event: { value: unknown }) => {
        this.isDraggingGizmo = Boolean(event.value);
        this.requestRender();
      };

      const onObjectChange = () => {
        const obj = gizmo.object;
        if (!obj || !obj.userData.nodeId) return;
        this.updateSelectionHelper();
        this.requestRender();
        const transform = this.extractTransform(obj);
        this.callbacks?.onNodeTransformPreview(String(obj.userData.nodeId), transform);
      };

      const onMouseUp = () => {
        const obj = gizmo.object;
        if (!obj || !obj.userData.nodeId) return;
        const transform = this.extractTransform(obj);
        this.callbacks?.onNodeTransformCommit(String(obj.userData.nodeId), transform);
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
          const isPanGesture = e.buttons === 2 || e.buttons === 4 || e.shiftKey;
          if (isPanGesture) {
            this.cameraController.pan(dx, dy);
          } else {
            this.cameraController.rotate(-dx * 0.0072, -dy * 0.0072);
          }
          this.applyCameraPose();
          this.requestRender();
        } else if (this.activePointers.size === 2) {
          const pts = Array.from(this.activePointers.values());
          const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
          const center = {
            x: (pts[0].x + pts[1].x) * 0.5,
            y: (pts[0].y + pts[1].y) * 0.5,
          };

          const panDx = center.x - this.prevPinchCenter.x;
          const panDy = center.y - this.prevPinchCenter.y;
          const pinchDelta = this.prevPinchDist - dist;

          this.cameraController.pan(panDx, panDy);
          if (Math.abs(pinchDelta) > 0.25) {
            this.cameraController.zoom(pinchDelta * 0.01);
          }

          this.prevPinchDist = dist;
          this.prevPinchCenter = center;
          this.applyCameraPose();
          this.requestRender();
        }
      };

      const onPointerUp = (e: PointerEvent) => {
        const wasSingle = this.activePointers.size === 1;
        this.activePointers.delete(e.pointerId);

        if (this.activePointers.size === 1) {
          const remaining = Array.from(this.activePointers.values())[0];
          this.pointerDownPos = { ...remaining };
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
        this.cameraController.zoom(e.deltaY * 0.0012);
        this.applyCameraPose();
        this.requestRender();
      };

      const onContextMenu = (e: MouseEvent) => {
        e.preventDefault();
      };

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
          this.applyCameraPose();
          this.requestRender();
        }
      };

      const onContextLost = (e: Event) => {
        e.preventDefault();
        this.callbacks?.onEngineError?.('WebGL context lost. Attempting recovery.');
      };
      const onContextRestored = () => {
        this.requestRender();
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

      this.applyRenderPipelineSettings();
      this.applyWorldAtmosphereToScene(true);

      this.syncScene(this.snapshot);
      this.requestRender();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to initialize WebGL viewport';
      this.callbacks?.onEngineError?.(message);
    }
  }

  unmount(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    window.clearTimeout(this.frameId);
    if (this.pmremTimer !== null) {
      window.clearTimeout(this.pmremTimer);
      this.pmremTimer = null;
    }

    for (const cleanup of this.cleanupListeners) {
      cleanup();
    }
    this.cleanupListeners = [];
    this.activePointers.clear();

    this.transformControls?.detach();
    this.transformControls?.dispose();

    this.disposeComposer();
    this.clearInstancedBatches();
    this.disposeSceneObjects();
    this.primitiveCache.dispose();

    if (this.proxyGeometries) {
      Object.values(this.proxyGeometries).forEach((g) => g.dispose());
      this.proxyGeometries = null;
    }

    if (this.skyDome) {
      this.skyDome.geometry.dispose();
      this.skyDomeMaterial?.dispose();
      this.skyDome = null;
      this.skyDomeMaterial = null;
    }

    if (this.groundShadowDisc) {
      this.groundShadowDisc.geometry.dispose();
      (this.groundShadowDisc.material as THREE.Material).dispose();
      this.groundShadowDisc = null;
    }

    for (const tex of this.pmremCache.values()) {
      tex.dispose();
    }
    this.pmremCache.clear();
    this.envTexture = null;
    this.pmremGenerator?.dispose();
    this.pmremGenerator = null;

    if (this.renderer) {
      this.renderer.domElement.remove();
      this.renderer.dispose();
      this.renderer = null;
    }

    this.scene = null;
    this.camera = null;
    this.transformControls = null;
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
    this.applyWorldAtmosphereToScene(false);
    this.requestRender();
  }

  syncScene(snapshot: SceneSnapshot): void {
    this.snapshot = snapshot;
    if (!this.scene) return;

    const incomingIds = new Set(snapshot.nodes.map((n) => n.id));

    for (const [id, obj] of this.objectMap.entries()) {
      if (!incomingIds.has(id)) {
        if (this.transformControls?.object === obj) {
          this.transformControls.detach();
        }
        obj.parent?.remove(obj);
        this.disposeObjectResources(obj);
        this.objectMap.delete(id);
      }
    }

    for (const node of snapshot.nodes) {
      let obj = this.objectMap.get(node.id);
      const assetMismatch =
        node.type === 'model' && obj?.userData.assetId !== node.modelAsset?.assetId;
      if (!obj || obj.userData.nodeType !== node.type || assetMismatch) {
        if (obj) {
          if (this.transformControls?.object === obj) {
            this.transformControls.detach();
          }
          obj.parent?.remove(obj);
          this.disposeObjectResources(obj);
        }
        obj = this.createObjectForNode(node);
        this.objectMap.set(node.id, obj);
      }
      this.applyNodeProps(obj, node);
    }

    for (const node of snapshot.nodes) {
      const obj = this.objectMap.get(node.id);
      if (!obj) continue;
      const targetParent: THREE.Object3D =
        node.parentId && this.objectMap.has(node.parentId)
          ? this.objectMap.get(node.parentId)!
          : this.sceneRoot;
      if (obj.parent !== targetParent) {
        targetParent.add(obj);
      }
    }

    this.collectLodNodes();
    this.balanceStudioFillLights(snapshot.nodes);
    this.setSelection(snapshot.selectedId, snapshot.selectedSubmeshIndex ?? null);
    this.rebuildInstancedBatches();
    this.requestRender();
  }

  updateNode(node: SceneNode, hint: SceneUpdateHint = 'full'): void {
    const idx = this.snapshot.nodes.findIndex((n) => n.id === node.id);
    const prevVisibility = idx >= 0 ? this.snapshot.nodes[idx].visible : node.visible;
    if (idx >= 0) {
      this.snapshot.nodes[idx] = node;
    }

    const obj = this.objectMap.get(node.id);
    if (!obj) {
      this.syncScene(this.snapshot);
      return;
    }

    if (hint === 'meta') {
      obj.name = node.name;
      return;
    }

    if (hint === 'transform') {
      obj.position.set(
        node.transform.position.x,
        node.transform.position.y,
        node.transform.position.z,
      );
      obj.rotation.set(
        THREE.MathUtils.degToRad(node.transform.rotation.x),
        THREE.MathUtils.degToRad(node.transform.rotation.y),
        THREE.MathUtils.degToRad(node.transform.rotation.z),
      );
      obj.scale.set(
        node.transform.scale.x,
        node.transform.scale.y,
        node.transform.scale.z,
      );
      obj.updateMatrixWorld(true);

      // Update batched instance matrix in-place if this node lives in an InstancedMesh
      const batched = this.batchedNodeLookup.get(node.id);
      if (batched) {
        batched.mesh.setMatrixAt(batched.slot, obj.matrixWorld);
        batched.mesh.instanceMatrix.needsUpdate = true;
      }

      if (this.snapshot.selectedId === node.id) {
        this.updateSelectionHelper();
      }
      this.requestRender();
      return;
    }

    if (hint === 'material') {
      if (node.material) {
        this.applyNodeMaterial(obj, node);
      }
      if (isPrimitiveShapeType(node.type)) {
        // Re-batch if texture presence or transmission/wireframe changed batch eligibility
        this.rebuildInstancedBatches();
      }
      this.requestRender();
      return;
    }

    if (hint === 'light') {
      this.applyLightProps(obj, node);
      this.balanceStudioFillLights(this.snapshot.nodes);
      this.requestRender();
      return;
    }

    // Full or visibility update
    this.applyNodeProps(obj, node);
    const targetParent: THREE.Object3D =
      node.parentId && this.objectMap.has(node.parentId)
        ? this.objectMap.get(node.parentId)!
        : this.sceneRoot;
    if (obj.parent !== targetParent) {
      targetParent.add(obj);
    }

    if (prevVisibility !== node.visible || hint === 'full') {
      this.balanceStudioFillLights(this.snapshot.nodes);
      this.rebuildInstancedBatches();
    }
    this.updateSelectionHelper();
    this.requestRender();
  }

  setSelection(nodeId: string | null, submeshIndex: number | null = null): void {
    const prevSelected = this.snapshot.selectedId;
    const prevSubmesh = this.snapshot.selectedSubmeshIndex ?? null;
    this.snapshot = {
      ...this.snapshot,
      selectedId: nodeId,
      selectedSubmeshIndex: nodeId ? submeshIndex : null,
    };
    if (!this.scene || !this.transformControls) return;

    if (prevSelected !== nodeId) {
      // Unbatch newly selected primitive / re-batch previous selected primitive
      this.rebuildInstancedBatches();
    }

    if (!nodeId || !this.objectMap.has(nodeId)) {
      this.transformControls.detach();
      if (this.outlinePass) {
        this.outlinePass.selectedObjects = [];
      }
      if (prevSelected !== nodeId || prevSubmesh !== null) {
        this.applyRenderPipelineSettings();
      }
      this.requestRender();
      return;
    }

    const obj = this.objectMap.get(nodeId)!;
    if (obj.visible) {
      this.transformControls.attach(obj);
    } else {
      this.transformControls.detach();
    }

    if (prevSelected !== nodeId || prevSubmesh !== submeshIndex || !this.outlinePass) {
      this.applyRenderPipelineSettings();
    }
    this.updateSelectionHelper();
    this.requestRender();
  }

  setTransformMode(mode: TransformMode): void {
    if (!this.transformControls) return;
    this.transformControls.setMode(mode);
    this.requestRender();
  }

  setViewportSettings(settings: ViewportSettings): void {
    this.viewportSettings = { ...settings };
    if (this.gridHelper) {
      this.gridHelper.visible = settings.showGrid;
    }
    if (this.axesHelper) {
      this.axesHelper.visible = settings.showAxes;
    }
    if (this.transformControls) {
      this.transformControls.translationSnap = settings.snapToGrid ? 0.25 : null;
      this.transformControls.rotationSnap = settings.snapToGrid
        ? THREE.MathUtils.degToRad(15)
        : null;
      this.transformControls.scaleSnap = settings.snapToGrid ? 0.1 : null;
    }
    if (this.camera && Math.abs(this.camera.fov - settings.fov) > 0.1) {
      this.camera.fov = settings.fov;
      this.camera.updateProjectionMatrix();
    }
    this.requestRender();
  }

  setRenderSettings(settings: RenderSettings): void {
    const prevPerf = this.renderSettings.performanceMode;
    const prevLod1 = this.renderSettings.lodDist1;
    const prevLod2 = this.renderSettings.lodDist2;
    this.renderSettings = { ...settings };
    this.applyRenderPipelineSettings();
    if (
      prevPerf !== settings.performanceMode ||
      prevLod1 !== settings.lodDist1 ||
      prevLod2 !== settings.lodDist2
    ) {
      this.syncLodDistances();
    }
    this.requestRender();
  }

  setCameraMode(mode: CameraMode): void {
    this.cameraController.setMode(mode);
    this.applyCameraPose();
    this.requestRender();
  }

  setCameraPreset(preset: CameraPreset): void {
    this.cameraController.setPreset(preset, this.isSoftwareGl);
    this.lastTransitionTime = performance.now();
    this.applyCameraPose();
    this.requestRender();
  }

  moveCameraFree(forward: number, right: number, up: number): void {
    this.cameraController.moveFree(forward, right, up);
    this.applyCameraPose();
    this.requestRender();
  }

  resetCamera(): void {
    this.cameraController.reset(this.isSoftwareGl);
    this.lastTransitionTime = performance.now();
    this.applyCameraPose();
    this.requestRender();
  }

  focusSelected(): void {
    const targetObj = this.snapshot.selectedId
      ? this.objectMap.get(this.snapshot.selectedId)
      : null;

    const center = new THREE.Vector3(0, 0.5, 0);
    let radius = 1.6;
    if (targetObj) {
      targetObj.getWorldPosition(center);
      const box = new THREE.Box3().setFromObject(targetObj);
      const sphere = new THREE.Sphere();
      box.getBoundingSphere(sphere);
      if (Number.isFinite(sphere.radius) && sphere.radius > 0.1) {
        radius = sphere.radius;
      }
    }

    this.cameraController.focusOn(
      { x: center.x, y: center.y, z: center.z },
      radius,
      this.isSoftwareGl,
    );
    this.lastTransitionTime = performance.now();
    this.applyCameraPose();
    this.requestRender();
  }

  alignViewToNode(nodeId: string): void {
    const node = this.snapshot.nodes.find((n) => n.id === nodeId);
    const obj = this.objectMap.get(nodeId);
    if (!node || !obj) return;
    const worldPos = new THREE.Vector3();
    obj.getWorldPosition(worldPos);
    this.cameraController.alignToPose(
      { x: worldPos.x, y: worldPos.y, z: worldPos.z },
      node.transform.rotation,
    );
    if (node.camera && this.camera) {
      this.camera.fov = node.camera.fov;
      this.camera.near = node.camera.near;
      this.camera.far = node.camera.far;
      this.camera.updateProjectionMatrix();
    }
    this.applyCameraPose();
    this.requestRender();
  }

  getCameraState(): CameraPoseState {
    return this.cameraController.getState();
  }

  setCameraState(state: CameraPoseState): void {
    this.cameraController.setState(state);
    this.applyCameraPose();
    this.requestRender();
  }

  getMemoryStats(): EngineMemoryStats {
    const originalTris = this.countOriginalTriangles();
    return {
      bvhBytes: 0,
      textureBytes:
        (this.assetRegistry?.getEstimatedMemoryBytes() ?? 0) +
        (this.textureRegistry?.getEstimatedMemoryBytes() ?? 0),
      triangleCount: originalTris,
    };
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    if (!paused) {
      this.requestRender();
    }
  }

  async exportImage(options: ExportImageOptions): Promise<Blob> {
    if (!this.renderer || !this.scene || !this.camera) {
      throw new Error('Real-Time renderer is not mounted.');
    }
    if (options.signal?.aborted) {
      throw new Error('Export cancelled.');
    }

    const targetW = Math.max(64, Math.round(options.width));
    const targetH = Math.max(64, Math.round(options.height));
    const caps = probeDeviceGraphicsCapabilities();
    const budget = planExportMemoryBudget(targetW, targetH, 1, caps, 'realtime');
    if (!budget.valid) {
      throw new Error(budget.reason || 'Export dimensions exceed Real-Time GPU budget.');
    }

    options.onProgress?.(0.15, 0, 1);

    const prevGrid = this.gridHelper?.visible ?? false;
    const prevAxes = this.axesHelper?.visible ?? false;
    const prevOutline = this.outlinePass?.enabled ?? false;
    const prevOutlineObjs = this.outlinePass ? [...this.outlinePass.selectedObjects] : [];
    const gizmoHelper = this.transformControls?.getHelper();
    const prevGizmo = gizmoHelper?.visible ?? false;

    const toggledProxies: THREE.Object3D[] = [];
    this.sceneRoot.traverse((child) => {
      if (child.userData.isProxy && child.visible) {
        child.visible = false;
        toggledProxies.push(child);
      }
    });

    // Temporarily restore any distance-culled objects so full scene exports cleanly
    const culledRestores: THREE.Object3D[] = [];
    for (const [id, obj] of this.objectMap.entries()) {
      const node = this.snapshot.nodes.find((n) => n.id === id);
      if (node?.visible && obj.userData.culledByDistance) {
        obj.visible = true;
        culledRestores.push(obj);
      }
    }

    if (this.gridHelper) this.gridHelper.visible = false;
    if (this.axesHelper) this.axesHelper.visible = false;
    if (this.outlinePass) {
      this.outlinePass.enabled = false;
      this.outlinePass.selectedObjects = [];
    }
    if (gizmoHelper) gizmoHelper.visible = false;

    // Force highest detail (LOD 0 in Three.js = original mesh) for final still export
    const lodRestores: Array<{ lod: THREE.LOD; autoUpdate: boolean }> = [];
    for (const lod of this.lodNodes) {
      lodRestores.push({ lod, autoUpdate: lod.autoUpdate });
      lod.autoUpdate = false;
      lod.levels.forEach((lvl, idx) => {
        lvl.object.visible = idx === 0;
      });
    }

    const prevAspect = this.camera.aspect;
    const prevPixelRatio = this.renderer.getPixelRatio();
    const prevSize = new THREE.Vector2();
    this.renderer.getSize(prevSize);
    const prevExposure = this.renderer.toneMappingExposure;

    try {
      this.renderer.toneMappingExposure =
        options.renderSettings.exposure * this.worldSettings.worldExposure;
      this.renderer.setPixelRatio(1);
      this.renderer.setSize(targetW, targetH, false);
      this.camera.aspect = targetW / targetH;
      this.camera.updateProjectionMatrix();

      if (this.shouldUseComposer() && this.composer) {
        this.composer.setPixelRatio(1);
        this.composer.setSize(targetW, targetH);
        this.composer.render();
      } else {
        this.renderer.render(this.scene, this.camera);
      }

      if (options.targetCanvas) {
        if (options.targetCanvas.width !== targetW || options.targetCanvas.height !== targetH) {
          options.targetCanvas.width = targetW;
          options.targetCanvas.height = targetH;
        }
        const ctx = options.targetCanvas.getContext('2d');
        ctx?.drawImage(this.renderer.domElement, 0, 0, targetW, targetH);
      }

      options.onProgress?.(0.85, 1, 1);

      const blob = await new Promise<Blob>((resolve, reject) => {
        const srcCanvas = options.targetCanvas ?? this.renderer!.domElement;
        srcCanvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('Failed to encode PNG image.'))),
          'image/png',
        );
      });

      options.onProgress?.(1, 1, 1);
      return blob;
    } finally {
      for (const entry of lodRestores) {
        entry.lod.autoUpdate = entry.autoUpdate;
      }
      for (const obj of culledRestores) obj.visible = false;
      for (const p of toggledProxies) p.visible = true;
      if (this.gridHelper) this.gridHelper.visible = prevGrid;
      if (this.axesHelper) this.axesHelper.visible = prevAxes;
      if (this.outlinePass) {
        this.outlinePass.enabled = prevOutline;
        this.outlinePass.selectedObjects = prevOutlineObjs;
      }
      if (gizmoHelper) gizmoHelper.visible = prevGizmo;

      this.renderer.toneMappingExposure = prevExposure;
      this.renderer.setPixelRatio(prevPixelRatio);
      this.renderer.setSize(prevSize.x, prevSize.y, false);
      this.renderer.domElement.style.width = '100%';
      this.renderer.domElement.style.height = '100%';
      this.camera.aspect = prevAspect;
      this.camera.updateProjectionMatrix();
      this.applyResolutionAndScale();
      this.requestRender();
    }
  }

  resize(width: number, height: number): void {
    this.viewportSize = { width: Math.max(width, 1), height: Math.max(height, 1) };
    if (!this.renderer || !this.camera) return;
    this.applyResolutionAndScale();
    this.requestRender();
  }

  requestRender(): void {
    if (this.disposed || this.paused || !this.renderer || !this.scene || !this.camera) return;
    if (this.renderBusy) {
      this.renderDirty = true;
      return;
    }
    this.renderBusy = true;

    this.frameId = requestAnimationFrame(() => {
      if (this.disposed || !this.renderer || !this.scene || !this.camera) {
        this.renderBusy = false;
        return;
      }

      this.renderDirty = false;
      const now = performance.now();
      const dt = Math.min((now - (this.lastTransitionTime || now)) / 1000, 0.05);
      this.lastTransitionTime = now;

      const worldDt = Math.min((now - (this.lastFrameClockMs || now)) / 1000, 0.1);
      this.lastFrameClockMs = now;
      if (
        this.worldSettings.environmentMode === 'sky' &&
        this.worldSettings.cloudsEnabled &&
        this.worldSettings.cloudSpeed > 0.01
      ) {
        this.worldAnimTimeSec += worldDt;
        if (this.skyDomeMaterial) {
          this.skyDomeMaterial.uniforms.uCloudOffset.value =
            this.worldAnimTimeSec * this.worldSettings.cloudSpeed * 0.04;
        }
      }

      const transitioning = this.cameraController.stepTransition(dt, this.isSoftwareGl);
      if (this.cameraController.hasActiveTransition() || transitioning) {
        this.applyCameraPose();
      }

      if (this.skyDome) {
        this.skyDome.position.copy(this.camera.position);
      }

      this.applyDistanceCulling();

      // Update THREE.LOD active tiers before drawing
      for (const lod of this.lodNodes) {
        if (lod.visible) {
          lod.update(this.camera);
        }
      }

      const drawStart = performance.now();
      if (this.shouldUseComposer() && this.composer) {
        this.composer.render();
      } else {
        this.renderer.render(this.scene, this.camera);
      }
      const drawMs = performance.now() - drawStart;
      this.renderer.domElement.dataset.renderedDebugMode = this.renderSettings.materialDebugMode;
      this.renderer.domElement.dataset.renderFrameSeq = String(++this.renderFrameSeq);

      this.pushProfilerMetrics(drawMs);

      const cloudsAnimating =
        !this.isSoftwareGl &&
        this.worldSettings.environmentMode === 'sky' &&
        this.worldSettings.cloudsEnabled &&
        this.worldSettings.cloudSpeed > 0.02;

      const done = () => {
        this.renderBusy = false;
        if (this.renderDirty || transitioning || cloudsAnimating) {
          this.requestRender();
        }
      };

      if (this.isSoftwareGl) {
        this.afterDraw(done);
      } else {
        done();
      }
    });
  }

  private applyDistanceCulling(): void {
    if (!this.camera) return;
    const enabled = this.renderSettings.distanceCullingEnabled;
    const maxDist = Math.max(8, this.renderSettings.distanceCullingMax);
    const camPos = this.camera.position;
    const worldPos = new THREE.Vector3();

    for (const node of this.snapshot.nodes) {
      const obj = this.objectMap.get(node.id);
      if (!obj) continue;
      if (!enabled || !node.visible || node.id === this.snapshot.selectedId || isLightNodeType(node.type) || node.type === 'camera') {
        if (obj.userData.culledByDistance) {
          obj.userData.culledByDistance = false;
          obj.visible = node.visible;
        }
        continue;
      }
      obj.getWorldPosition(worldPos);
      const dist = camPos.distanceTo(worldPos);
      const shouldCull = dist > maxDist;
      if (shouldCull) {
        obj.userData.culledByDistance = true;
        obj.visible = false;
      } else if (obj.userData.culledByDistance) {
        obj.userData.culledByDistance = false;
        obj.visible = node.visible;
      }
    }
  }

  private pushProfilerMetrics(drawMs: number): void {
    if (!this.profiler || !this.renderer) return;
    const info = this.renderer.info;
    const renderedTris = info.render.triangles;
    const originalTris = this.countOriginalTriangles();
    const assetBytes =
      (this.assetRegistry?.getEstimatedMemoryBytes() ?? 0) +
      (this.textureRegistry?.getEstimatedMemoryBytes() ?? 0);

    // Derive human-readable active LOD status from mounted THREE.LOD instances
    let activeLodLabel: 'LOD 0 (Coarse)' | 'LOD 1 (Medium)' | 'Original' = 'Original';
    if (this.lodNodes.length > 0) {
      let maxTier = 0;
      for (const lod of this.lodNodes) {
        if (!lod.visible) continue;
        const levelIdx = lod.getCurrentLevel?.() ?? 0;
        if (levelIdx > maxTier) maxTier = levelIdx;
      }
      // Remember: Three.js THREE.LOD stores index 0=Original, 1=Medium, 2=Coarse
      activeLodLabel =
        maxTier === 2 ? 'LOD 0 (Coarse)' : maxTier === 1 ? 'LOD 1 (Medium)' : 'Original';
    }

    this.profiler.recordFrameRendered(drawMs, {
      objectCount: this.snapshot.nodes.length,
      triangleCount: renderedTris,
      originalTriangleCount: Math.max(originalTris, renderedTris),
      drawCalls: info.render.calls,
      gpuGeometryCount: info.memory.geometries,
      gpuTextureCount: info.memory.textures,
      gpuEstimatedBytes: assetBytes,
      activeEngineId: this.descriptor.id,
      activeLodLabel,
      ptSamples: 0,
      ptTargetSamples: 0,
    });
  }

  private applyCameraPose(): void {
    if (!this.camera) return;
    const pose = this.cameraController.getPose();
    this.camera.position.set(pose.position.x, pose.position.y, pose.position.z);
    this.camera.quaternion.set(
      pose.orientation.x,
      pose.orientation.y,
      pose.orientation.z,
      pose.orientation.w,
    );
    this.camera.up.set(pose.up.x, pose.up.y, pose.up.z);
    this.camera.updateMatrixWorld();

    if (this.renderer) {
      const dom = this.renderer.domElement;
      dom.dataset.cameraMode = pose.mode;
      dom.dataset.cameraPitchDeg = String(Math.round((pose.pitch * 180) / Math.PI));
      dom.dataset.cameraYawDeg = String(Math.round((pose.yaw * 180) / Math.PI));
    }
  }

  private composerConfigKey = '';

  private isDebugModeActive(): boolean {
    return this.renderSettings.materialDebugMode !== 'lit';
  }

  private shouldUseComposer(): boolean {
    const s = this.renderSettings;
    const perf = s.performanceMode;
    if (this.isDebugModeActive()) {
      return Boolean(this.snapshot.selectedId) || s.antiAliasing === 'fxaa';
    }
    return (
      Boolean(this.snapshot.selectedId) ||
      s.antiAliasing === 'fxaa' ||
      Math.abs(s.gamma - 2.2) > 0.01 ||
      Math.abs(s.contrast - 1.0) > 0.01 ||
      (s.bloomEnabled && !perf) ||
      (s.dofEnabled && !perf) ||
      (s.motionBlurEnabled && !perf) ||
      (s.ambientOcclusion && !perf && !this.isSoftwareGl)
    );
  }

  private getDesiredComposerConfigKey(): string {
    const s = this.renderSettings;
    const perf = s.performanceMode;
    const dbg = this.isDebugModeActive();
    return [
      dbg ? 'dbg' : '',
      this.snapshot.selectedId ? 'sel' : '',
      !dbg && s.ambientOcclusion && !perf && !this.isSoftwareGl ? 'ao' : '',
      !dbg && s.bloomEnabled && !perf ? 'bloom' : '',
      !dbg && s.dofEnabled && !perf ? 'dof' : '',
      !dbg && s.motionBlurEnabled && !perf ? 'mb' : '',
      !dbg && (Math.abs(s.gamma - 2.2) > 0.01 || Math.abs(s.contrast - 1.0) > 0.01) ? 'cg' : '',
      s.antiAliasing === 'fxaa' ? 'fxaa' : '',
    ]
      .filter(Boolean)
      .join('|');
  }

  private applyRenderPipelineSettings(): void {
    if (!this.renderer || !this.scene || !this.camera) return;
    const s = this.renderSettings;
    const debugIdx = Math.max(0, MATERIAL_DEBUG_MODES.indexOf(s.materialDebugMode));
    const isDebug = debugIdx > 0;
    this.debugModeUniform.value = debugIdx;
    if (this.skyDomeMaterial) {
      this.skyDomeMaterial.uniforms.uDxDebugMode.value = debugIdx;
    }

    this.applyResolutionAndScale();

    if (isDebug) {
      this.renderer.toneMapping = THREE.NoToneMapping;
      this.renderer.toneMappingExposure = 1.0;
    } else {
      if (s.renderQuality === 'draft') {
        this.renderer.toneMapping = THREE.LinearToneMapping;
      } else if (s.renderQuality === 'standard') {
        this.renderer.toneMapping = THREE.ReinhardToneMapping;
      } else {
        this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      }
      this.renderer.toneMappingExposure = s.exposure * this.worldSettings.worldExposure;
    }

    const shadowsActive = !this.isSoftwareGl && s.shadowQuality !== 'off' && !s.performanceMode;
    this.renderer.shadowMap.enabled = shadowsActive;
    if (s.shadowQuality === 'low') {
      this.renderer.shadowMap.type = THREE.BasicShadowMap;
    } else if (s.shadowQuality === 'medium') {
      this.renderer.shadowMap.type = THREE.PCFShadowMap;
    } else {
      this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    }

    if (this.keyLight) {
      this.keyLight.castShadow = shadowsActive;
      this.keyLight.shadow.radius =
        s.shadowQuality === 'high' ? 4 : s.shadowQuality === 'medium' ? 2 : 1;
      if (
        this.keyLight.shadow.mapSize.width !== s.shadowResolution ||
        this.keyLight.shadow.mapSize.height !== s.shadowResolution
      ) {
        this.keyLight.shadow.mapSize.set(s.shadowResolution, s.shadowResolution);
        this.keyLight.shadow.map?.dispose();
        this.keyLight.shadow.map = null;
      }
    }

    const texEnvScale = s.textureQuality === 'low' ? 0.72 : s.textureQuality === 'medium' ? 0.9 : 1.0;
    const envEnabled = this.worldSettings.environmentLightingEnabled !== false;
    this.scene.environment = envEnabled ? this.envTexture : null;
    this.scene.environmentIntensity = envEnabled
      ? this.worldSettings.environmentIntensity * texEnvScale
      : 0;

    if (this.shouldUseComposer()) {
      const desiredKey = this.getDesiredComposerConfigKey();
      if (this.composer && this.composerConfigKey !== desiredKey) {
        this.disposeComposer();
      }
      this.ensureComposerPasses(desiredKey);
      this.updateSelectionHelper();
      if (this.outlinePass) {
        this.outlinePass.enabled = Boolean(this.snapshot.selectedId);
      }
      if (this.ssaoPass) {
        this.ssaoPass.enabled =
          !isDebug && s.ambientOcclusion && !s.performanceMode && !this.isSoftwareGl;
      }
      if (this.bloomPass) {
        this.bloomPass.enabled = !isDebug && s.bloomEnabled && !s.performanceMode;
        this.bloomPass.strength = s.bloomIntensity;
        this.bloomPass.radius = s.bloomRadius;
        this.bloomPass.threshold = s.bloomThreshold;
      }
      if (this.bokehPass) {
        this.bokehPass.enabled = !isDebug && s.dofEnabled && !s.performanceMode;
        const uniforms = this.bokehPass.uniforms as Record<string, THREE.IUniform>;
        if (uniforms.focus) uniforms.focus.value = s.dofFocusDistance;
        if (uniforms.aperture) uniforms.aperture.value = s.dofAperture * 0.001;
      }
      if (this.afterimagePass) {
        this.afterimagePass.enabled = !isDebug && s.motionBlurEnabled && !s.performanceMode;
        this.afterimagePass.damp = s.motionBlurAmount;
      }
      if (this.colorGradePass) {
        this.colorGradePass.enabled = !isDebug;
        this.colorGradePass.uniforms.uContrast.value = s.contrast;
        this.colorGradePass.uniforms.uGamma.value = s.gamma;
        this.colorGradePass.uniforms.uAoDarken.value =
          s.ambientOcclusion && (s.performanceMode || this.isSoftwareGl) ? 0.35 : 0.0;
      }
      if (this.fxaaPass) {
        this.fxaaPass.enabled = s.antiAliasing === 'fxaa';
      }
    } else if (this.composer) {
      this.disposeComposer();
    }

    const dom = this.renderer.domElement;
    dom.dataset.renderScale = String(s.renderScale);
    dom.dataset.exposure = String(s.exposure);
    dom.dataset.gamma = String(s.gamma);
    dom.dataset.contrast = String(s.contrast);
    dom.dataset.bloom = String(s.bloomEnabled);
    dom.dataset.ao = String(s.ambientOcclusion);
    dom.dataset.shadowRes = String(s.shadowResolution);
    dom.dataset.perfMode = String(s.performanceMode);
    dom.dataset.debugMode = s.materialDebugMode;
  }

  private applyResolutionAndScale(): void {
    if (!this.renderer || !this.camera) return;
    const s = this.renderSettings;
    const { width, height } = this.viewportSize;
    const aspect = width / Math.max(height, 1);

    let targetW = width;
    let targetH = height;

    if (s.resolution !== 'native') {
      const capH = s.resolution === '720p' ? 720 : s.resolution === '1080p' ? 1080 : 1440;
      if (height > capH || width > capH * aspect) {
        targetH = capH;
        targetW = Math.round(capH * aspect);
      }
    }

    const previewFactor =
      s.previewQuality === 'low' ? 0.72 : s.previewQuality === 'medium' ? 0.88 : 1.0;
    const perfFactor = s.performanceMode ? 0.75 : 1.0;

    const baseRatio = this.isSoftwareGl
      ? 1.0
      : Math.min(window.devicePixelRatio || 1, s.pixelRatio);

    const effectiveRatio = THREE.MathUtils.clamp(
      baseRatio * s.renderScale * previewFactor * perfFactor,
      0.4,
      this.isSoftwareGl ? 1.25 : 2.5,
    );

    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();

    this.renderer.setPixelRatio(effectiveRatio);
    this.renderer.setSize(targetW, targetH, false);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';

    if (this.composer) {
      this.composer.setPixelRatio(effectiveRatio);
      this.composer.setSize(targetW, targetH);
      if (this.outlinePass) {
        this.outlinePass.setSize(targetW, targetH);
      }
      if (this.fxaaPass) {
        this.fxaaPass.material.uniforms.resolution.value.set(
          1 / Math.max(targetW * effectiveRatio, 1),
          1 / Math.max(targetH * effectiveRatio, 1),
        );
      }
      if (this.bloomPass) {
        this.bloomPass.resolution.set(targetW, targetH);
      }
    }
  }

  private ensureComposerPasses(configKey: string): void {
    if (this.composer || !this.renderer || !this.scene || !this.camera) return;

    const s = this.renderSettings;
    const perf = s.performanceMode;
    const isDebug = this.isDebugModeActive();
    const { width, height } = this.viewportSize;
    const composer = new EffectComposer(this.renderer);
    this.composerConfigKey = configKey;

    const renderPass = new RenderPass(this.scene, this.camera);
    composer.addPass(renderPass);
    this.renderPass = renderPass;

    if (this.snapshot.selectedId) {
      const outline = new OutlinePass(new THREE.Vector2(width, height), this.scene, this.camera);
      outline.edgeStrength = 3.2;
      outline.edgeGlow = 0.18;
      outline.edgeThickness = 1.6;
      outline.pulsePeriod = 0;
      outline.visibleEdgeColor.set('#FACC15');
      outline.hiddenEdgeColor.set('#CA8A04');
      composer.addPass(outline);
      this.outlinePass = outline;
    }

    if (!isDebug && s.ambientOcclusion && !perf && !this.isSoftwareGl) {
      const ssao = new SSAOPass(this.scene, this.camera, width, height);
      ssao.kernelRadius = 10;
      ssao.minDistance = 0.005;
      ssao.maxDistance = 0.12;
      composer.addPass(ssao);
      this.ssaoPass = ssao;
    }

    if (!isDebug && s.bloomEnabled && !perf) {
      const bloom = new UnrealBloomPass(
        new THREE.Vector2(width, height),
        s.bloomIntensity,
        s.bloomRadius,
        s.bloomThreshold,
      );
      composer.addPass(bloom);
      this.bloomPass = bloom;
    }

    if (!isDebug && s.dofEnabled && !perf) {
      const bokeh = new BokehPass(this.scene, this.camera, {
        focus: s.dofFocusDistance,
        aperture: s.dofAperture * 0.001,
        maxblur: 0.012,
      });
      composer.addPass(bokeh);
      this.bokehPass = bokeh;
    }

    if (!isDebug && s.motionBlurEnabled && !perf) {
      const afterimage = new AfterimagePass(s.motionBlurAmount);
      composer.addPass(afterimage);
      this.afterimagePass = afterimage;
    }

    const output = new OutputPass();
    composer.addPass(output);
    this.outputPass = output;

    if (!isDebug && (Math.abs(s.gamma - 2.2) > 0.01 || Math.abs(s.contrast - 1.0) > 0.01)) {
      const colorGrade = new ShaderPass(ColorGradeShader);
      composer.addPass(colorGrade);
      this.colorGradePass = colorGrade;
    }

    if (s.antiAliasing === 'fxaa') {
      const fxaa = new ShaderPass(FXAAShader);
      composer.addPass(fxaa);
      this.fxaaPass = fxaa;
    }

    this.composer = composer;
    this.applyResolutionAndScale();
  }

  private disposeComposer(): void {
    this.outlinePass?.dispose?.();
    this.ssaoPass?.dispose?.();
    this.bloomPass?.dispose?.();
    this.composer?.dispose();
    this.composer = null;
    this.composerConfigKey = '';
    this.renderPass = null;
    this.outlinePass = null;
    this.ssaoPass = null;
    this.bloomPass = null;
    this.bokehPass = null;
    this.afterimagePass = null;
    this.colorGradePass = null;
    this.outputPass = null;
    this.fxaaPass = null;
  }

  private afterDraw(cb: () => void): void {
    if (!this.renderer) {
      cb();
      return;
    }
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (!gl || typeof gl.fenceSync !== 'function') {
      this.frameId = window.setTimeout(cb, 16);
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
        this.frameId = window.setTimeout(cb, 16);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private setupSkyDome(scene: THREE.Scene): void {
    const geo = new THREE.SphereGeometry(220, 32, 20);
    const mat = new THREE.ShaderMaterial({
      vertexShader: WORLD_SKY_DOME_VERTEX,
      fragmentShader: WORLD_SKY_DOME_FRAGMENT,
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: true,
      uniforms: {
        uDxDebugMode: { value: 0 },
        uSkyVisible: { value: 1.0 },
        uBackgroundColor: { value: new THREE.Vector3(0, 0, 0) },
        uEnvMode: { value: 0 },
        uEnvMap: { value: null },
        uEnvRotation: { value: 0 },
        uEnvIntensity: { value: 1.0 },
        uZenithColor: { value: new THREE.Vector3(0.16, 0.44, 0.88) },
        uHorizonColor: { value: new THREE.Vector3(0.62, 0.82, 0.98) },
        uNadirColor: { value: new THREE.Vector3(0.1, 0.14, 0.22) },
        uSunDir: { value: new THREE.Vector3(0.4, 0.7, 0.5) },
        uSunColor: { value: new THREE.Vector3(1.0, 0.96, 0.9) },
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
        uHeightFog: { value: 0.35 },
      },
    });
    const dome = new THREE.Mesh(geo, mat);
    dome.frustumCulled = false;
    dome.renderOrder = -1000;
    this.skyDome = dome;
    this.skyDomeMaterial = mat;
    scene.add(dome);
  }

  private applyWorldAtmosphereToScene(immediatePmrem: boolean): void {
    if (!this.scene) return;
    const w = this.worldSettings;
    const atmo = computeAtmosphereState(w, this.worldAnimTimeSec);

    const uploadedAsset =
      w.environmentMode === 'hdri' && w.uploadedHdriId
        ? this.worldEnvRegistry?.get(w.uploadedHdriId) ?? null
        : null;
    const isHdriTex = Boolean(uploadedAsset);

    const bgState = resolveUnifiedBackgroundState(w);
    const bgColor = new THREE.Color().setRGB(
      bgState.effectiveLinearRgb[0],
      bgState.effectiveLinearRgb[1],
      bgState.effectiveLinearRgb[2],
      THREE.LinearSRGBColorSpace,
    );

    if (this.skyDomeMaterial) {
      const u = this.skyDomeMaterial.uniforms;
      u.uSkyVisible.value = bgState.showProceduralSky ? 1.0 : 0.0;
      u.uBackgroundColor.value.set(
        bgState.effectiveLinearRgb[0],
        bgState.effectiveLinearRgb[1],
        bgState.effectiveLinearRgb[2],
      );
      u.uEnvMode.value = isHdriTex ? 1 : 0;
      u.uEnvMap.value = uploadedAsset ? ensureThreeEquirectTexture(uploadedAsset) : null;
      u.uEnvRotation.value = THREE.MathUtils.degToRad(w.hdriRotation);
      u.uEnvIntensity.value = w.environmentIntensity;
      u.uZenithColor.value.set(...atmo.zenithColor);
      u.uHorizonColor.value.set(...atmo.horizonColor);
      u.uNadirColor.value.set(...atmo.nadirColor);
      u.uSunDir.value.set(...atmo.sunDirection);
      u.uSunColor.value.set(...atmo.sunColor);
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
      u.uHeightFog.value = atmo.heightFog;
    }

    if (this.skyDome) {
      this.skyDome.visible = bgState.showProceduralSky;
    }
    if (this.groundShadowDisc) {
      this.groundShadowDisc.visible = bgState.showProceduralSky;
    }
    this.scene.background = bgState.showProceduralSky ? null : bgColor;

    if (w.fogEnabled && w.fogDensity > 0.0001) {
      const fogColor = new THREE.Color().setRGB(
        atmo.fogColor[0],
        atmo.fogColor[1],
        atmo.fogColor[2],
        THREE.LinearSRGBColorSpace,
      );
      const effectiveDensity = w.fogDensity * (1 - 0.12 * w.heightFog);
      if (this.scene.fog instanceof THREE.FogExp2) {
        this.scene.fog.color.copy(fogColor);
        this.scene.fog.density = effectiveDensity;
      } else {
        this.scene.fog = new THREE.FogExp2(fogColor.getHex(), effectiveDensity);
      }
    } else {
      this.scene.fog = null;
    }

    this.balanceStudioFillLights(this.snapshot.nodes, atmo);

    if (this.renderer) {
      this.renderer.toneMappingExposure = this.renderSettings.exposure * w.worldExposure;
    }
    const texEnvScale =
      this.renderSettings.textureQuality === 'low'
        ? 0.72
        : this.renderSettings.textureQuality === 'medium'
          ? 0.9
          : 1.0;
    const envLightingOn = w.environmentLightingEnabled !== false;
    this.scene.environmentIntensity = envLightingOn ? w.environmentIntensity * texEnvScale : 0;
    this.scene.environmentRotation.set(0, THREE.MathUtils.degToRad(w.hdriRotation), 0);

    const envAsset =
      uploadedAsset ?? getOrGenerateSkyPanorama(w, 128, 64);
    this.schedulePmremUpdate(envAsset.id, envAsset, immediatePmrem);
  }

  private schedulePmremUpdate(
    cacheKey: string,
    envAsset: ReturnType<typeof getOrGenerateSkyPanorama>,
    immediate: boolean,
  ): void {
    if (!this.scene || !this.pmremGenerator) return;
    const envLightingOn = this.worldSettings.environmentLightingEnabled !== false;
    const cached = this.pmremCache.get(cacheKey);
    if (cached) {
      this.envTexture = cached;
      this.scene.environment = envLightingOn ? cached : null;
      this.lastPmremKey = cacheKey;
      return;
    }

    if (this.pmremTimer !== null) {
      window.clearTimeout(this.pmremTimer);
      this.pmremTimer = null;
    }

    const applyEnv = () => {
      if (this.disposed || !this.scene || !this.pmremGenerator) return;
      if (this.lastPmremKey === cacheKey && this.pmremCache.has(cacheKey)) return;
      const equirect = ensureThreeEquirectTexture(envAsset);
      const pmrem = this.pmremGenerator.fromEquirectangular(equirect).texture;
      if (this.pmremCache.size >= 8) {
        const oldest = this.pmremCache.keys().next().value;
        if (oldest) {
          this.pmremCache.get(oldest)?.dispose();
          this.pmremCache.delete(oldest);
        }
      }
      this.pmremCache.set(cacheKey, pmrem);
      this.envTexture = pmrem;
      this.scene.environment =
        this.worldSettings.environmentLightingEnabled !== false ? pmrem : null;
      this.lastPmremKey = cacheKey;
      this.requestRender();
    };

    if (immediate) {
      applyEnv();
    } else {
      this.pmremTimer = window.setTimeout(applyEnv, 120);
    }
  }

  private setupStudioLighting(scene: THREE.Scene): void {
    const hemi = new THREE.HemisphereLight(0xa5b4fc, 0x1e1b4b, 0.75);
    this.hemiLight = hemi;
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff5e4, 1.6);
    keyLight.position.set(6, 9, 5);
    if (!this.isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.camera.left = -8;
      keyLight.shadow.camera.right = 8;
      keyLight.shadow.camera.top = 8;
      keyLight.shadow.camera.bottom = -8;
      keyLight.shadow.camera.near = 0.5;
      keyLight.shadow.camera.far = 30;
      keyLight.shadow.bias = -0.0005;
      keyLight.shadow.normalBias = 0.02;
    }
    this.keyLight = keyLight;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.45);
    rimLight.position.set(-6, 4, -6);
    this.rimLight = rimLight;
    scene.add(rimLight);
  }

  private setupStudioFloor(scene: THREE.Scene): void {
    const grid = new THREE.GridHelper(24, 24, 0x38bdf8, 0x1e293b);
    grid.position.y = 0.002;
    const gridMat = grid.material as THREE.Material | THREE.Material[];
    if (Array.isArray(gridMat)) {
      gridMat.forEach((m) => {
        m.transparent = true;
        m.opacity = 0.48;
      });
    } else {
      gridMat.transparent = true;
      gridMat.opacity = 0.48;
    }
    this.gridHelper = grid;
    scene.add(grid);

    const axes = new THREE.AxesHelper(1.5);
    axes.position.y = 0.01;
    this.axesHelper = axes;
    scene.add(axes);

    const discGeo = new THREE.CircleGeometry(42, 48);
    discGeo.rotateX(-Math.PI / 2);
    const discMat = new THREE.MeshStandardMaterial({
      color: 0x0f1422,
      roughness: 0.92,
      metalness: 0.05,
    });
    this.installDebugShaderHook(discMat);
    const disc = new THREE.Mesh(discGeo, discMat);
    disc.position.y = -0.005;
    disc.receiveShadow = !this.isSoftwareGl;
    disc.visible = this.worldSettings.skyVisible !== false;
    this.groundShadowDisc = disc;
    scene.add(disc);
  }

  private balanceStudioFillLights(
    nodes: SceneNode[],
    precomputedAtmo?: ReturnType<typeof computeAtmosphereState>,
  ): void {
    const isHdriMode =
      this.worldSettings.environmentMode === 'hdri' &&
      Boolean(this.worldSettings.uploadedHdriId) &&
      Boolean(this.worldEnvRegistry?.get(this.worldSettings.uploadedHdriId!));

    const hasUserLights = nodes.some((n) => n.visible && isLightNodeType(n.type));
    const fillBalance = computeUnifiedStudioFillBalance(
      hasUserLights,
      this.worldSettings.environmentLightingEnabled !== false,
      isHdriMode,
    );

    if (!fillBalance.enabled) {
      if (this.hemiLight) this.hemiLight.intensity = 0;
      if (this.keyLight) this.keyLight.intensity = 0;
      if (this.rimLight) this.rimLight.intensity = 0;
      return;
    }

    const atmo = precomputedAtmo ?? computeAtmosphereState(this.worldSettings, this.worldAnimTimeSec);

    if (this.hemiLight) {
      const aoScale = this.renderSettings.ambientOcclusion ? 0.8 : 1.0;
      this.hemiLight.color.setRGB(
        atmo.ambientSkyColor[0],
        atmo.ambientSkyColor[1],
        atmo.ambientSkyColor[2],
        THREE.LinearSRGBColorSpace,
      );
      this.hemiLight.groundColor.setRGB(
        atmo.ambientGroundColor[0],
        atmo.ambientGroundColor[1],
        atmo.ambientGroundColor[2],
        THREE.LinearSRGBColorSpace,
      );
      this.hemiLight.intensity = atmo.ambientIntensity * aoScale * fillBalance.ambientFillScale;
    }
    if (this.keyLight) {
      this.keyLight.position.set(
        atmo.dominantDirection[0] * 14,
        atmo.dominantDirection[1] * 14,
        atmo.dominantDirection[2] * 14,
      );
      this.keyLight.color.setRGB(
        atmo.dominantColor[0],
        atmo.dominantColor[1],
        atmo.dominantColor[2],
        THREE.LinearSRGBColorSpace,
      );
      this.keyLight.intensity = atmo.dominantIntensity * fillBalance.userFillScale;
    }
    if (this.rimLight) {
      this.rimLight.intensity = 0.45 * fillBalance.userFillScale;
    }
  }

  private countOriginalTriangles(): number {
    let total = 0;
    const byId = new Map<string, SceneNode>();
    for (const n of this.snapshot.nodes) byId.set(n.id, n);

    for (const node of this.snapshot.nodes) {
      if (!node.visible) continue;
      let parentCheck: SceneNode | undefined = node.parentId ? byId.get(node.parentId) : undefined;
      let visible = true;
      while (parentCheck) {
        if (!parentCheck.visible) {
          visible = false;
          break;
        }
        parentCheck = parentCheck.parentId ? byId.get(parentCheck.parentId) : undefined;
      }
      if (!visible) continue;

      if (node.type === 'model' && node.modelAsset && this.assetRegistry) {
        const asset = this.assetRegistry.get(node.modelAsset.assetId);
        total += asset?.triangleCount ?? node.modelAsset.triangleCount;
      } else if (isPrimitiveShapeType(node.type)) {
        total += countGeometryTriangles(this.primitiveCache.get(node.type));
      }
    }
    return total;
  }

  private createObjectForNode(node: SceneNode): THREE.Object3D {
    let obj: THREE.Object3D;
    const pg = this.proxyGeometries!;

    if (node.type === 'group') {
      obj = new THREE.Group();
    } else if (node.type === 'pointLight') {
      const group = new THREE.Group();
      const light = new THREE.PointLight(
        node.light?.color ?? '#FDE047',
        node.light?.intensity ?? 8,
        node.light?.distance ?? 18,
        2,
      );
      light.castShadow = !this.isSoftwareGl && (node.light?.castShadow ?? true);
      group.add(light);

      const bulb = new THREE.Mesh(
        pg.bulb,
        new THREE.MeshStandardMaterial({
          color: node.light?.color ?? '#FDE047',
          emissive: node.light?.color ?? '#FDE047',
          emissiveIntensity: 1.4,
          roughness: 0.2,
        }),
      );
      bulb.userData.nodeId = node.id;
      bulb.userData.isProxy = true;
      bulb.userData.sharedGeo = true;
      group.add(bulb);

      const cage = new THREE.Mesh(
        pg.cage,
        new THREE.MeshBasicMaterial({
          color: node.light?.color ?? '#FDE047',
          wireframe: true,
          transparent: true,
          opacity: 0.65,
        }),
      );
      cage.userData.nodeId = node.id;
      cage.userData.isProxy = true;
      cage.userData.sharedGeo = true;
      group.add(cage);

      obj = group;
    } else if (node.type === 'directionalLight') {
      const group = new THREE.Group();
      const light = new THREE.DirectionalLight(
        node.light?.color ?? '#FFF3C4',
        node.light?.intensity ?? 2.2,
      );
      light.castShadow = !this.isSoftwareGl && (node.light?.castShadow ?? true);
      light.shadow.mapSize.set(1024, 1024);
      light.shadow.camera.left = -8;
      light.shadow.camera.right = 8;
      light.shadow.camera.top = 8;
      light.shadow.camera.bottom = -8;
      light.shadow.bias = -0.0005;
      light.target.position.set(0, 0, -1);
      group.add(light);
      group.add(light.target);

      const sunCore = new THREE.Mesh(
        pg.sunCore,
        new THREE.MeshBasicMaterial({ color: node.light?.color ?? '#FFF3C4' }),
      );
      sunCore.userData.nodeId = node.id;
      sunCore.userData.isProxy = true;
      sunCore.userData.sharedGeo = true;
      group.add(sunCore);

      const rayLine = new THREE.LineSegments(
        pg.sunRay,
        new THREE.LineBasicMaterial({ color: node.light?.color ?? '#FFF3C4' }),
      );
      rayLine.userData.isProxy = true;
      rayLine.userData.sharedGeo = true;
      group.add(rayLine);

      obj = group;
    } else if (node.type === 'spotLight') {
      const group = new THREE.Group();
      const light = new THREE.SpotLight(
        node.light?.color ?? '#38BDF8',
        node.light?.intensity ?? 14,
        node.light?.distance ?? 24,
        THREE.MathUtils.degToRad(node.light?.angle ?? 32),
        node.light?.penumbra ?? 0.45,
        2,
      );
      light.castShadow = !this.isSoftwareGl && (node.light?.castShadow ?? true);
      light.shadow.mapSize.set(1024, 1024);
      light.shadow.bias = -0.0004;
      light.target.position.set(0, 0, -1);
      group.add(light);
      group.add(light.target);

      const housing = new THREE.Mesh(
        pg.spotHousing,
        new THREE.MeshBasicMaterial({
          color: node.light?.color ?? '#38BDF8',
          wireframe: true,
        }),
      );
      housing.rotation.x = Math.PI / 2;
      housing.userData.nodeId = node.id;
      housing.userData.isProxy = true;
      housing.userData.sharedGeo = true;
      group.add(housing);

      obj = group;
    } else if (node.type === 'areaLight') {
      const group = new THREE.Group();
      const w = node.light?.width ?? 2.4;
      const h = node.light?.height ?? 1.6;
      const light = new THREE.RectAreaLight(
        node.light?.color ?? '#F8FAFC',
        node.light?.intensity ?? 6.5,
        w,
        h,
      );
      group.add(light);

      const panel = new THREE.Mesh(
        pg.areaPanel,
        new THREE.MeshBasicMaterial({
          color: node.light?.color ?? '#F8FAFC',
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.14,
          depthWrite: false,
        }),
      );
      panel.name = 'areaLightPanelProxy';
      panel.scale.set(w, h, 1);
      panel.userData.nodeId = node.id;
      panel.userData.isProxy = true;
      panel.userData.sharedGeo = true;
      group.add(panel);

      const border = new THREE.LineSegments(
        pg.areaBorder,
        new THREE.LineBasicMaterial({
          color: node.light?.color ?? '#F8FAFC',
          transparent: true,
          opacity: 0.72,
        }),
      );
      border.name = 'areaLightBorderProxy';
      border.scale.set(w, h, 1);
      border.userData.isProxy = true;
      border.userData.sharedGeo = true;
      group.add(border);

      obj = group;
    } else if (node.type === 'camera') {
      const group = new THREE.Group();

      const bodyMat = new THREE.MeshStandardMaterial({
        color: '#1E293B',
        roughness: 0.45,
        metalness: 0.55,
      });
      const body = new THREE.Mesh(pg.camBody, bodyMat);
      body.userData.nodeId = node.id;
      body.userData.isProxy = true;
      body.userData.sharedGeo = true;
      group.add(body);

      const lensMat = new THREE.MeshStandardMaterial({
        color: '#38BDF8',
        roughness: 0.2,
        metalness: 0.85,
      });
      const lens = new THREE.Mesh(pg.camLens, lensMat);
      lens.rotation.x = Math.PI / 2;
      lens.position.set(0, 0, -0.34);
      lens.userData.nodeId = node.id;
      lens.userData.isProxy = true;
      lens.userData.sharedGeo = true;
      group.add(lens);

      const finder = new THREE.Mesh(pg.camFinder, bodyMat);
      finder.position.set(0, 0.18, 0.04);
      finder.userData.nodeId = node.id;
      finder.userData.isProxy = true;
      finder.userData.sharedGeo = true;
      group.add(finder);

      const frustum = new THREE.LineSegments(
        pg.camFrustum,
        new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.65 }),
      );
      frustum.userData.isProxy = true;
      frustum.userData.sharedGeo = true;
      group.add(frustum);

      obj = group;
    } else if (node.type === 'model') {
      const asset =
        node.modelAsset && this.assetRegistry
          ? this.assetRegistry.get(node.modelAsset.assetId)
          : null;
      const assetGroup =
        node.modelAsset && this.assetRegistry
          ? this.assetRegistry.instantiateThreeGroup(node.modelAsset.assetId)
          : null;

      if (assetGroup && asset) {
        this.prepareModelAssetGroup(assetGroup, asset, node.id);
        obj = assetGroup;
        obj.userData.assetId = node.modelAsset?.assetId;
      } else {
        obj = new THREE.Group();
      }
    } else if (isPrimitiveShapeType(node.type)) {
      const geometry = this.primitiveCache.get(node.type);
      const material = new THREE.MeshPhysicalMaterial({
        color: node.material?.color ?? '#8B5CF6',
        roughness: node.material?.roughness ?? 0.38,
        metalness: node.material?.metalness ?? 0.22,
        transmission: node.material?.transmission ?? 0,
        ior: node.material?.ior ?? 1.5,
        thickness: 0.5,
        emissive: node.material?.emissive ?? '#000000',
        emissiveIntensity: node.material?.emissiveIntensity ?? 0,
        wireframe: node.material?.wireframe ?? false,
        side:
          node.material?.doubleSided || node.type === 'plane'
            ? THREE.DoubleSide
            : THREE.FrontSide,
      });
      this.installDebugShaderHook(material);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.castShadow = !this.isSoftwareGl && node.type !== 'plane';
      mesh.receiveShadow = !this.isSoftwareGl;
      mesh.frustumCulled = true;
      mesh.userData.sharedGeo = true;
      obj = mesh;
    } else {
      obj = new THREE.Group();
    }

    obj.userData.nodeId = node.id;
    obj.userData.nodeType = node.type;
    return obj;
  }

  private prepareModelAssetGroup(
    assetGroup: THREE.Group,
    asset: ImportedAsset,
    nodeId: string,
  ): void {
    const lodByGeometry = new Map(
      asset.parts.filter((p) => p.lodSet?.isSimplifiable).map((p) => [p.geometry, p.lodSet!]),
    );
    const partIndexByGeometry = new Map<THREE.BufferGeometry, number>();
    asset.parts.forEach((p, idx) => partIndexByGeometry.set(p.geometry, idx));
    const [d1, d2] = this.getLodThresholds();

    const meshesToWrap: THREE.Mesh[] = [];
    let seqPartIdx = 0;
    assetGroup.traverse((child) => {
      child.userData.nodeId = nodeId;
      if ((child as THREE.Mesh).isMesh) {
        const m = child as THREE.Mesh;
        const resolvedIdx = partIndexByGeometry.get(m.geometry) ?? seqPartIdx;
        seqPartIdx++;
        m.userData.submeshIndex = resolvedIdx;
        m.castShadow = !this.isSoftwareGl;
        m.receiveShadow = !this.isSoftwareGl;
        m.frustumCulled = true;
        m.userData.sharedAssetGeo = true;

        ensureGeometryUv2(m.geometry);
        if (!m.geometry.boundingSphere) m.geometry.computeBoundingSphere();

        // Clone materials per node instance so editing/overriding one model never mutates asset cache
        if (Array.isArray(m.material)) {
          m.material = m.material.map((mat) => this.cloneAndRecordOriginalMaterial(mat));
        } else if (m.material) {
          m.material = this.cloneAndRecordOriginalMaterial(m.material);
        }

        if (lodByGeometry.has(m.geometry)) {
          meshesToWrap.push(m);
        }
      }
    });

    for (const origMesh of meshesToWrap) {
      const parent = origMesh.parent;
      const lodSet = lodByGeometry.get(origMesh.geometry);
      if (!parent || !lodSet) continue;

      const subIdx = origMesh.userData.submeshIndex as number;
      const lod = new THREE.LOD();
      lod.name = `${origMesh.name || 'Part'}_LOD`;
      lod.position.copy(origMesh.position);
      lod.quaternion.copy(origMesh.quaternion);
      lod.scale.copy(origMesh.scale);
      lod.userData.nodeId = nodeId;
      lod.userData.submeshIndex = subIdx;
      lod.userData.isLodRoot = true;

      // Move origMesh at local origin inside LOD (level 0 = high detail)
      origMesh.position.set(0, 0, 0);
      origMesh.rotation.set(0, 0, 0);
      origMesh.scale.set(1, 1, 1);

      const lod1Mesh = new THREE.Mesh(lodSet.lod1, origMesh.material);
      lod1Mesh.castShadow = origMesh.castShadow;
      lod1Mesh.receiveShadow = origMesh.receiveShadow;
      lod1Mesh.frustumCulled = true;
      lod1Mesh.userData.nodeId = nodeId;
      lod1Mesh.userData.submeshIndex = subIdx;
      lod1Mesh.userData.sharedAssetGeo = true;
      lod1Mesh.userData.sharesSiblingMaterial = true;

      const lod0Mesh = new THREE.Mesh(lodSet.lod0, origMesh.material);
      lod0Mesh.castShadow = origMesh.castShadow;
      lod0Mesh.receiveShadow = origMesh.receiveShadow;
      lod0Mesh.frustumCulled = true;
      lod0Mesh.userData.nodeId = nodeId;
      lod0Mesh.userData.submeshIndex = subIdx;
      lod0Mesh.userData.sharedAssetGeo = true;
      lod0Mesh.userData.sharesSiblingMaterial = true;

      lod.addLevel(origMesh, 0);
      lod.addLevel(lod1Mesh, d1);
      lod.addLevel(lod0Mesh, d2);

      parent.remove(origMesh);
      parent.add(lod);
    }
  }

  private getLodThresholds(): [number, number] {
    const scale = this.isSoftwareGl || this.renderSettings.performanceMode ? 0.7 : 1.0;
    const d1 = Math.max(1.5, this.renderSettings.lodDist1 * scale);
    const d2 = Math.max(d1 + 2, this.renderSettings.lodDist2 * scale);
    return [d1, d2];
  }

  private syncLodDistances(): void {
    const [d1, d2] = this.getLodThresholds();
    for (const lod of this.lodNodes) {
      if (lod.levels.length >= 3) {
        lod.levels[1].distance = d1;
        lod.levels[2].distance = d2;
      }
    }
  }

  private collectLodNodes(): void {
    this.lodNodes = [];
    this.sceneRoot.traverse((child) => {
      if ((child as THREE.LOD).isLOD) {
        this.lodNodes.push(child as THREE.LOD);
      }
    });
  }

  private cloneAndRecordOriginalMaterial(srcMat: THREE.Material): THREE.MeshPhysicalMaterial {
    const physical =
      (srcMat as THREE.MeshPhysicalMaterial).isMeshPhysicalMaterial
        ? (srcMat.clone() as THREE.MeshPhysicalMaterial)
        : this.upgradeMaterialToPhysical(srcMat);

    // Mark original imported textures so node disposal does NOT dispose AssetRegistry textures
    const texFields = [
      'map',
      'normalMap',
      'roughnessMap',
      'metalnessMap',
      'aoMap',
      'bumpMap',
      'displacementMap',
      'alphaMap',
      'emissiveMap',
      'specularIntensityMap',
      'specularColorMap',
    ] as const;

    for (const k of texFields) {
      const tex = physical[k];
      if (tex) {
        tex.userData.sharedAssetTex = true;
      }
    }

    const snap: OriginalMaterialSnapshot = {
      color: physical.color.getHex(),
      roughness: physical.roughness,
      metalness: physical.metalness,
      emissive: physical.emissive.getHex(),
      emissiveIntensity: physical.emissiveIntensity,
      opacity: physical.opacity,
      transparent: physical.transparent,
      alphaTest: physical.alphaTest,
      side: physical.side,
      wireframe: physical.wireframe,
      transmission: physical.transmission,
      ior: physical.ior,
      specularIntensity: physical.specularIntensity,
      specularColor: physical.specularColor.getHex(),
      normalScaleX: physical.normalScale.x,
      normalScaleY: physical.normalScale.y,
      aoMapIntensity: physical.aoMapIntensity,
      bumpScale: physical.bumpScale,
      displacementScale: physical.displacementScale,
      map: physical.map,
      normalMap: physical.normalMap,
      roughnessMap: physical.roughnessMap,
      metalnessMap: physical.metalnessMap,
      aoMap: physical.aoMap,
      bumpMap: physical.bumpMap,
      displacementMap: physical.displacementMap,
      alphaMap: physical.alphaMap,
      emissiveMap: physical.emissiveMap,
      specularIntensityMap: physical.specularIntensityMap,
      specularColorMap: physical.specularColorMap,
    };

    physical.userData.originalSnapshot = snap;
    this.installDebugShaderHook(physical);
    return physical;
  }

  private installDebugShaderHook(
    mat: THREE.MeshPhysicalMaterial | THREE.MeshStandardMaterial,
  ): void {
    const debugUniform = this.debugModeUniform;
    mat.customProgramCacheKey = () => 'dx_pbr_debug_v2';
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uDxDebugMode = debugUniform;
      shader.fragmentShader =
        'uniform int uDxDebugMode;\n' +
        shader.fragmentShader
          .replace(
            '#include <opaque_fragment>',
            `
          #include <opaque_fragment>
          if (uDxDebugMode > 0) {
            vec3 dbgCol = diffuseColor.rgb;
            if (uDxDebugMode == 2) {
              dbgCol = normalize(transpose(mat3(viewMatrix)) * normal) * 0.5 + 0.5;
            } else if (uDxDebugMode == 3) {
              dbgCol = vec3(roughnessFactor);
            } else if (uDxDebugMode == 4) {
              dbgCol = vec3(metalnessFactor);
            } else if (uDxDebugMode == 5) {
              #ifdef USE_AOMAP
                float dxAo = (texture2D(aoMap, vAoMapUv).r - 1.0) * aoMapIntensity + 1.0;
                dbgCol = vec3(clamp(dxAo, 0.0, 1.0));
              #else
                dbgCol = vec3(1.0);
              #endif
            } else if (uDxDebugMode == 6) {
              #ifdef USE_BUMPMAP
                dbgCol = vec3(texture2D(bumpMap, vBumpMapUv).r);
              #else
                dbgCol = vec3(0.5);
              #endif
            } else if (uDxDebugMode == 7) {
              dbgCol = totalEmissiveRadiance;
            }
            gl_FragColor = vec4(dbgCol, 1.0);
          }
          `,
          )
          .replace(
            '#include <fog_fragment>',
            `
          if (uDxDebugMode == 0) {
            #include <fog_fragment>
          }
          `,
          );
    };
  }

  private upgradeMaterialToPhysical(srcMat: THREE.Material): THREE.MeshPhysicalMaterial {
    const std = srcMat as Partial<THREE.MeshStandardMaterial> & {
      shininess?: number;
      isMeshBasicMaterial?: boolean;
      isMeshPhongMaterial?: boolean;
      isMeshLambertMaterial?: boolean;
    };
    let resolvedRoughness = 0.5;
    if (typeof std.roughness === 'number' && Number.isFinite(std.roughness)) {
      resolvedRoughness = std.roughness;
    } else if (std.isMeshPhongMaterial && typeof std.shininess === 'number') {
      resolvedRoughness = Math.min(0.92, Math.max(0.08, 1 - Math.sqrt(Math.max(0, std.shininess) / 100)));
    } else if (std.isMeshLambertMaterial) {
      resolvedRoughness = 0.82;
    } else if (std.isMeshBasicMaterial) {
      resolvedRoughness = 0.55;
    }
    const resolvedMetalness =
      typeof std.metalness === 'number' && Number.isFinite(std.metalness)
        ? std.metalness
        : std.isMeshPhongMaterial
          ? 0.08
          : 0.0;
    const isUnlit = Boolean(std.isMeshBasicMaterial);
    return new THREE.MeshPhysicalMaterial({
      color: std.color ? std.color.clone() : new THREE.Color('#CBD5E1'),
      roughness: resolvedRoughness,
      metalness: resolvedMetalness,
      emissive: !isUnlit && std.emissive ? std.emissive.clone() : new THREE.Color('#000000'),
      emissiveIntensity: !isUnlit ? (std.emissiveIntensity ?? 0) : 0,
      opacity: srcMat.opacity ?? 1,
      transparent: srcMat.transparent ?? false,
      alphaTest: srcMat.alphaTest ?? 0,
      side: srcMat.side ?? THREE.FrontSide,
      wireframe: std.wireframe ?? false,
      map: std.map ?? null,
      normalMap: std.normalMap ?? null,
      roughnessMap: std.roughnessMap ?? null,
      metalnessMap: std.metalnessMap ?? null,
      aoMap: std.aoMap ?? null,
      bumpMap: std.bumpMap ?? null,
      displacementMap: std.displacementMap ?? null,
      alphaMap: std.alphaMap ?? null,
      emissiveMap: std.emissiveMap ?? null,
    });
  }

  private applyNodeProps(obj: THREE.Object3D, node: SceneNode): void {
    obj.name = node.name;
    obj.visible = node.visible;
    obj.position.set(node.transform.position.x, node.transform.position.y, node.transform.position.z);
    obj.rotation.set(
      THREE.MathUtils.degToRad(node.transform.rotation.x),
      THREE.MathUtils.degToRad(node.transform.rotation.y),
      THREE.MathUtils.degToRad(node.transform.rotation.z),
    );
    obj.scale.set(node.transform.scale.x, node.transform.scale.y, node.transform.scale.z);

    if (isLightNodeType(node.type) && node.light) {
      this.applyLightProps(obj, node);
    } else if (node.material) {
      this.applyNodeMaterial(obj, node);
    }
  }

  private applyLightProps(obj: THREE.Object3D, node: SceneNode): void {
    if (!node.light) return;
    for (const child of obj.children) {
      if ((child as THREE.PointLight).isPointLight) {
        const light = child as THREE.PointLight;
        light.color.set(node.light.color);
        light.intensity = node.light.intensity;
        light.distance = node.light.distance;
        light.castShadow = !this.isSoftwareGl && (node.light.castShadow ?? true);
      } else if ((child as THREE.DirectionalLight).isDirectionalLight) {
        const light = child as THREE.DirectionalLight;
        light.color.set(node.light.color);
        light.intensity = node.light.intensity;
        light.castShadow = !this.isSoftwareGl && (node.light.castShadow ?? true);
      } else if ((child as THREE.SpotLight).isSpotLight) {
        const light = child as THREE.SpotLight;
        light.color.set(node.light.color);
        light.intensity = node.light.intensity;
        light.distance = node.light.distance;
        light.angle = THREE.MathUtils.degToRad(node.light.angle ?? 32);
        light.penumbra = node.light.penumbra ?? 0.45;
        light.castShadow = !this.isSoftwareGl && (node.light.castShadow ?? true);
      } else if ((child as THREE.RectAreaLight).isRectAreaLight) {
        const light = child as THREE.RectAreaLight;
        light.color.set(node.light.color);
        light.intensity = node.light.intensity;
        light.width = node.light.width ?? 2.4;
        light.height = node.light.height ?? 1.6;
      } else if ((child as THREE.Mesh).isMesh) {
        const mesh = child as THREE.Mesh;
        if (mesh.name === 'areaLightPanelProxy') {
          mesh.scale.set(node.light.width ?? 2.4, node.light.height ?? 1.6, 1);
        }
        const mat = mesh.material;
        if (mat && !Array.isArray(mat)) {
          if ('color' in mat && mat.color instanceof THREE.Color) {
            mat.color.set(node.light.color);
          }
          if ('emissive' in mat && mat.emissive instanceof THREE.Color) {
            mat.emissive.set(node.light.color);
          }
        }
      } else if ((child as THREE.LineSegments).isLineSegments) {
        const lineSeg = child as THREE.LineSegments;
        if (lineSeg.name === 'areaLightBorderProxy') {
          lineSeg.scale.set(node.light.width ?? 2.4, node.light.height ?? 1.6, 1);
        }
        const mat = lineSeg.material;
        if (mat && !Array.isArray(mat) && 'color' in mat && mat.color instanceof THREE.Color) {
          mat.color.set(node.light.color);
        }
      }
    }
  }

  private wrapTextureWithUvTransform(
    mat: THREE.MeshPhysicalMaterial,
    wrapperKey: string,
    cacheToken: string,
    baseTex: THREE.Texture | null | undefined,
    uvScaleX: number,
    uvScaleY: number,
    uvOffX: number,
    uvOffY: number,
  ): THREE.Texture | null {
    if (!baseTex) return null;

    const needsTransform =
      Math.abs(uvScaleX - 1) > 1e-4 ||
      Math.abs(uvScaleY - 1) > 1e-4 ||
      Math.abs(uvOffX) > 1e-4 ||
      Math.abs(uvOffY) > 1e-4;

    if (!needsTransform) {
      return baseTex;
    }

    if (!mat.userData.uvTexWrappers) {
      mat.userData.uvTexWrappers = new Map<string, { assetId: string; tex: THREE.Texture }>();
    }
    const wrappers = mat.userData.uvTexWrappers as Map<
      string,
      { assetId: string; tex: THREE.Texture }
    >;
    const existing = wrappers.get(wrapperKey);
    if (existing && existing.assetId === cacheToken) {
      existing.tex.wrapS = THREE.RepeatWrapping;
      existing.tex.wrapT = THREE.RepeatWrapping;
      existing.tex.repeat.set(uvScaleX, uvScaleY);
      existing.tex.offset.set(uvOffX, uvOffY);
      return existing.tex;
    }

    const cloned = baseTex.clone();
    cloned.wrapS = THREE.RepeatWrapping;
    cloned.wrapT = THREE.RepeatWrapping;
    cloned.minFilter = THREE.LinearMipmapLinearFilter;
    cloned.magFilter = THREE.LinearFilter;
    cloned.generateMipmaps = true;
    cloned.anisotropy = Math.max(cloned.anisotropy ?? 1, this.maxAnisotropy);
    cloned.repeat.set(uvScaleX, uvScaleY);
    cloned.offset.set(uvOffX, uvOffY);
    cloned.needsUpdate = true;
    wrappers.set(wrapperKey, { assetId: cacheToken, tex: cloned });
    return cloned;
  }

  private resolveUserPbrTexture(
    mat: THREE.MeshPhysicalMaterial,
    slotKey: PbrTextureSlotKey,
    texId: string | undefined,
    colorSpace: 'srgb' | 'linear',
    uvScaleX: number,
    uvScaleY: number,
    uvOffX: number,
    uvOffY: number,
  ): THREE.Texture | null {
    if (!texId || !this.textureRegistry) return null;
    const baseTex = this.textureRegistry.getOrCreateThreeTexture(
      texId,
      colorSpace,
      this.maxAnisotropy,
    );
    if (!baseTex) return null;

    return this.wrapTextureWithUvTransform(
      mat,
      slotKey,
      `${texId}:${colorSpace}`,
      baseTex,
      uvScaleX,
      uvScaleY,
      uvOffX,
      uvOffY,
    );
  }

  private applyNodeMaterial(obj: THREE.Object3D, node: SceneNode): void {
    const baseMatData = node.material;
    if (!baseMatData) return;

    const seenMaterials = new Set<THREE.Material>();
    obj.traverse((child) => {
      if (!(child as THREE.Mesh).isMesh || child.userData.isProxy) return;
      const mesh = child as THREE.Mesh;
      const subIdx =
        typeof mesh.userData.submeshIndex === 'number' ? mesh.userData.submeshIndex : null;
      const activeMatData =
        node.type === 'model' && subIdx !== null && node.submeshMaterials?.[subIdx]
          ? node.submeshMaterials[subIdx]
          : baseMatData;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) {
        if (!m || seenMaterials.has(m)) continue;
        seenMaterials.add(m);
        this.applyMaterialDataToThreeMaterial(
          m as THREE.MeshPhysicalMaterial,
          activeMatData,
          node.type,
        );
      }
    });
  }

  private applyMaterialDataToThreeMaterial(
    mat: THREE.MeshPhysicalMaterial,
    data: MaterialData,
    nodeType: NodeType,
  ): void {
    const orig = mat.userData.originalSnapshot as OriginalMaterialSnapshot | undefined;
    const ov = data.overriddenFields;
    const preserveSubmesh =
      nodeType === 'model' &&
      Boolean(orig) &&
      (data.useSubmeshMaterials === true || Boolean(ov));

    const ux = data.uvScale?.x ?? 1;
    const uy = data.uvScale?.y ?? 1;
    const ox = data.uvOffset?.x ?? 0;
    const oy = data.uvOffset?.y ?? 0;

    const resolveOrig = (key: string, tex: THREE.Texture | null | undefined) =>
      this.wrapTextureWithUvTransform(mat, `orig:${key}`, `orig:${key}:${tex?.uuid ?? ''}`, tex, ux, uy, ox, oy);

    const slots = data.textures ?? {};
    const uBase = this.resolveUserPbrTexture(mat, 'baseColor', slots.baseColor, 'srgb', ux, uy, ox, oy);
    const uNormal = this.resolveUserPbrTexture(mat, 'normal', slots.normal, 'linear', ux, uy, ox, oy);
    const uRough = this.resolveUserPbrTexture(mat, 'roughness', slots.roughness, 'linear', ux, uy, ox, oy);
    const uMetal = this.resolveUserPbrTexture(mat, 'metalness', slots.metalness, 'linear', ux, uy, ox, oy);
    const uAo = this.resolveUserPbrTexture(mat, 'ao', slots.ao, 'linear', ux, uy, ox, oy);
    const uHeight = this.resolveUserPbrTexture(mat, 'height', slots.height, 'linear', ux, uy, ox, oy);
    const uOpacity = this.resolveUserPbrTexture(mat, 'opacity', slots.opacity, 'linear', ux, uy, ox, oy);
    const uEmissive = this.resolveUserPbrTexture(mat, 'emissive', slots.emissive, 'srgb', ux, uy, ox, oy);
    const uSpecular = this.resolveUserPbrTexture(mat, 'specular', slots.specular, 'srgb', ux, uy, ox, oy);

    if (preserveSubmesh && orig) {
      // Preserve imported GLB/OBJ/FBX scalars & original submesh maps, overlaying only explicitly edited fields & user maps
      if (ov?.color) {
        mat.color.set(data.color);
      } else {
        mat.color.setHex(uBase ? 0xffffff : orig.color);
      }
      mat.roughness = ov?.roughness ? data.roughness : uRough ? 1.0 : orig.roughness;
      mat.metalness = ov?.metalness ? data.metalness : uMetal ? 1.0 : orig.metalness;
      mat.transmission = ov?.transmission ? (data.transmission ?? 0) : orig.transmission;
      mat.ior = ov?.ior ? (data.ior ?? 1.5) : orig.ior;
      mat.wireframe = ov?.wireframe ? Boolean(data.wireframe) : orig.wireframe;

      mat.map = uBase ?? resolveOrig('map', orig.map);
      mat.normalMap = uNormal ?? resolveOrig('normalMap', orig.normalMap);
      const ns = uNormal || ov?.normalStrength ? (data.normalStrength ?? 1.0) : orig.normalScaleX;
      mat.normalScale.set(
        ns,
        uNormal || ov?.normalStrength ? (data.normalStrength ?? 1.0) : orig.normalScaleY,
      );
      mat.roughnessMap = uRough ?? resolveOrig('roughnessMap', orig.roughnessMap);
      mat.metalnessMap = uMetal ?? resolveOrig('metalnessMap', orig.metalnessMap);
      mat.aoMap = uAo ?? resolveOrig('aoMap', orig.aoMap);
      mat.aoMapIntensity = uAo || ov?.aoIntensity ? (data.aoIntensity ?? 1.0) : orig.aoMapIntensity;

      if (uHeight) {
        const hs = data.heightScale ?? 0.04;
        mat.bumpMap = uHeight;
        mat.bumpScale = hs * 2.5;
        mat.displacementMap = uHeight;
        mat.displacementScale = hs;
      } else {
        mat.bumpMap = resolveOrig('bumpMap', orig.bumpMap);
        mat.bumpScale = ov?.heightScale ? (data.heightScale ?? 0.04) * 2.5 : orig.bumpScale;
        mat.displacementMap = resolveOrig('displacementMap', orig.displacementMap);
        mat.displacementScale = ov?.heightScale ? (data.heightScale ?? 0.04) : orig.displacementScale;
      }

      mat.alphaMap = uOpacity ?? resolveOrig('alphaMap', orig.alphaMap);
      mat.opacity = uOpacity || ov?.opacity ? (data.opacity ?? 1) : orig.opacity;
      mat.transparent = Boolean(uOpacity) || orig.transparent || mat.opacity < 0.99;
      mat.alphaTest = uOpacity || orig.alphaTest > 0 ? Math.max(0.01, orig.alphaTest) : 0;

      if (uEmissive || ov?.emissive || ov?.emissiveIntensity) {
        mat.emissiveMap = uEmissive ?? resolveOrig('emissiveMap', orig.emissiveMap);
        if (ov?.emissive) {
          mat.emissive.set(data.emissive ?? '#000000');
        } else {
          mat.emissive.setHex(orig.emissive);
        }
        if (ov?.emissiveIntensity) {
          mat.emissiveIntensity = data.emissiveIntensity ?? 0;
        } else {
          mat.emissiveIntensity = orig.emissiveIntensity;
        }
      } else {
        mat.emissiveMap = resolveOrig('emissiveMap', orig.emissiveMap);
        mat.emissive.setHex(orig.emissive);
        mat.emissiveIntensity = orig.emissiveIntensity;
      }

      if (uSpecular || ov?.specularIntensity || ov?.specularColor) {
        mat.specularIntensityMap = uSpecular ?? resolveOrig('specularIntensityMap', orig.specularIntensityMap);
        mat.specularColorMap = uSpecular ?? resolveOrig('specularColorMap', orig.specularColorMap);
        mat.specularIntensity = ov?.specularIntensity || uSpecular ? (data.specularIntensity ?? 0.5) : orig.specularIntensity;
        if (ov?.specularColor && data.specularColor) {
          mat.specularColor.set(data.specularColor);
        } else {
          mat.specularColor.setHex(orig.specularColor);
        }
      } else {
        mat.specularIntensityMap = resolveOrig('specularIntensityMap', orig.specularIntensityMap);
        mat.specularColorMap = resolveOrig('specularColorMap', orig.specularColorMap);
        mat.specularIntensity = orig.specularIntensity;
      }

      mat.side = ov?.doubleSided ? (data.doubleSided ? THREE.DoubleSide : THREE.FrontSide) : orig.side;
      mat.needsUpdate = true;
      return;
    }

    // Standard full PBR property & texture application (Primitives or full overridden Model)
    mat.color.set(data.color ?? '#8B5CF6');
    mat.roughness = data.roughness ?? 0.38;
    mat.metalness = data.metalness ?? 0.22;
    mat.transmission = data.transmission ?? 0;
    mat.ior = data.ior ?? 1.5;
    mat.wireframe = Boolean(data.wireframe);

    const emissiveCol = data.emissive ?? '#000000';
    mat.emissive.set(emissiveCol);
    mat.emissiveIntensity = data.emissiveIntensity ?? 0;

    mat.opacity = data.opacity ?? 1;
    const hasAlpha = Boolean(uOpacity ?? orig?.alphaMap) || mat.opacity < 0.99;
    mat.transparent = hasAlpha;
    mat.alphaTest = hasAlpha ? Math.max(0.01, data.alphaTest ?? 0) : 0;

    const normalStr = data.normalStrength ?? 1.0;
    mat.normalScale.set(normalStr, normalStr);
    mat.aoMapIntensity = data.aoIntensity ?? 1.0;

    mat.specularIntensity = data.specularIntensity ?? 0.5;
    mat.specularColor.set(data.specularColor ?? '#FFFFFF');

    mat.side =
      data.doubleSided || nodeType === 'plane' || hasAlpha ? THREE.DoubleSide : THREE.FrontSide;

    // Bind textures (falling back to original imported submesh map if present on overridden model)
    mat.map = uBase ?? resolveOrig('map', orig?.map);
    mat.normalMap = uNormal ?? resolveOrig('normalMap', orig?.normalMap);
    mat.roughnessMap = uRough ?? resolveOrig('roughnessMap', orig?.roughnessMap);
    mat.metalnessMap = uMetal ?? resolveOrig('metalnessMap', orig?.metalnessMap);
    mat.aoMap = uAo ?? resolveOrig('aoMap', orig?.aoMap);

    const resolvedHeight =
      uHeight ??
      resolveOrig('displacementMap', orig?.displacementMap) ??
      resolveOrig('bumpMap', orig?.bumpMap);
    if (resolvedHeight) {
      const hs = data.heightScale ?? 0.04;
      mat.bumpMap = resolvedHeight;
      mat.bumpScale = hs * 2.5;
      mat.displacementMap = resolvedHeight;
      mat.displacementScale = hs;
    } else {
      mat.bumpMap = null;
      mat.bumpScale = 0;
      mat.displacementMap = null;
      mat.displacementScale = 0;
    }

    mat.alphaMap = uOpacity ?? resolveOrig('alphaMap', orig?.alphaMap);
    mat.emissiveMap = uEmissive ?? resolveOrig('emissiveMap', orig?.emissiveMap);

    const resolvedSpec = uSpecular ?? resolveOrig('specularColorMap', orig?.specularColorMap);
    mat.specularIntensityMap = resolvedSpec;
    mat.specularColorMap = resolvedSpec;

    mat.needsUpdate = true;
  }

  private buildBatchSignature(node: SceneNode): string | null {
    if (!isPrimitiveShapeType(node.type)) return null;
    if (node.id === this.snapshot.selectedId) return null;
    const m = node.material;
    if (!m) return null;
    if (m.wireframe || (m.transmission ?? 0) > 0.01) return null;
    if (m.textures && Object.values(m.textures).some(Boolean)) return null;
    if (
      m.uvScale &&
      (Math.abs(m.uvScale.x - 1) > 1e-4 || Math.abs(m.uvScale.y - 1) > 1e-4)
    ) {
      return null;
    }

    return [
      node.type,
      m.color.toLowerCase(),
      m.roughness.toFixed(2),
      m.metalness.toFixed(2),
      (m.opacity ?? 1).toFixed(2),
      (m.emissive ?? '#000000').toLowerCase(),
      (m.emissiveIntensity ?? 0).toFixed(2),
      (m.specularIntensity ?? 0.5).toFixed(2),
      m.doubleSided ? 'ds' : 'fs',
    ].join('|');
  }

  private clearInstancedBatches(): void {
    for (const child of this.instancedBatchGroup.children) {
      const im = child as THREE.InstancedMesh;
      if (im.isInstancedMesh) {
        (im.material as THREE.Material)?.dispose();
        im.dispose();
      }
    }
    this.instancedBatchGroup.clear();
    this.batchedNodeLookup.clear();

    // Restore all node objects onto default camera layer 0
    for (const obj of this.objectMap.values()) {
      obj.layers.set(0);
    }
  }

  private rebuildInstancedBatches(): void {
    this.clearInstancedBatches();
    if (!this.scene) return;

    this.sceneRoot.updateMatrixWorld(true);

    const byId = new Map<string, SceneNode>();
    for (const n of this.snapshot.nodes) byId.set(n.id, n);

    const groups = new Map<string, { nodes: SceneNode[]; objs: THREE.Mesh[] }>();
    for (const node of this.snapshot.nodes) {
      const sig = this.buildBatchSignature(node);
      if (!sig) continue;

      // Check effective hierarchy visibility
      let visible = node.visible;
      let pId = node.parentId;
      while (visible && pId) {
        const parent = byId.get(pId);
        if (!parent) break;
        if (!parent.visible) visible = false;
        pId = parent.parentId;
      }
      if (!visible) continue;

      const obj = this.objectMap.get(node.id);
      if (!obj || !(obj as THREE.Mesh).isMesh) continue;

      let entry = groups.get(sig);
      if (!entry) {
        entry = { nodes: [], objs: [] };
        groups.set(sig, entry);
      }
      entry.nodes.push(node);
      entry.objs.push(obj as THREE.Mesh);
    }

    for (const entry of groups.values()) {
      if (entry.nodes.length < 2) continue;

      const sampleNode = entry.nodes[0];
      const sampleMesh = entry.objs[0];
      const mat = (sampleMesh.material as THREE.Material).clone();
      this.installDebugShaderHook(mat as THREE.MeshPhysicalMaterial);
      const instMesh = new THREE.InstancedMesh(sampleMesh.geometry, mat, entry.nodes.length);
      instMesh.castShadow = !this.isSoftwareGl && sampleNode.type !== 'plane';
      instMesh.receiveShadow = !this.isSoftwareGl;
      instMesh.frustumCulled = false;

      const instanceNodeIds: string[] = [];
      for (let i = 0; i < entry.objs.length; i++) {
        const meshObj = entry.objs[i];
        meshObj.updateWorldMatrix(true, false);
        instMesh.setMatrixAt(i, meshObj.matrixWorld);
        meshObj.layers.set(31); // Hide individual duplicate from Layer 0 camera & raycaster
        instanceNodeIds.push(entry.nodes[i].id);
        this.batchedNodeLookup.set(entry.nodes[i].id, { mesh: instMesh, slot: i });
      }
      instMesh.instanceMatrix.needsUpdate = true;
      instMesh.userData.instanceNodeIds = instanceNodeIds;
      this.instancedBatchGroup.add(instMesh);
    }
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
    if (!this.renderer || !this.camera) return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointerVec.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerVec.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;

    this.raycaster.setFromCamera(this.pointerVec, this.camera);
    const pickables: THREE.Object3D[] = [];
    for (const obj of this.objectMap.values()) {
      if (obj.visible) pickables.push(obj);
    }
    for (const batch of this.instancedBatchGroup.children) {
      pickables.push(batch);
    }

    const hits = this.raycaster.intersectObjects(pickables, true);
    if (hits.length === 0) {
      this.lastTapTime = 0;
      this.lastTapNodeId = null;
      this.callbacks?.onNodeSelected(null, null);
      return;
    }

    const firstHit = hits[0];
    if (
      (firstHit.object as THREE.InstancedMesh).isInstancedMesh &&
      firstHit.instanceId !== undefined
    ) {
      const ids = firstHit.object.userData.instanceNodeIds as string[] | undefined;
      const pickedId = ids?.[firstHit.instanceId] ?? null;
      this.lastTapTime = performance.now();
      this.lastTapNodeId = pickedId;
      this.callbacks?.onNodeSelected(pickedId, null);
      return;
    }

    let current: THREE.Object3D | null = firstHit.object;
    while (current && !current.userData.nodeId) {
      current = current.parent;
    }

    const hitNodeId = current?.userData.nodeId ? String(current.userData.nodeId) : null;
    const hitSubmeshIdx =
      typeof firstHit.object.userData.submeshIndex === 'number'
        ? firstHit.object.userData.submeshIndex
        : null;

    const now = performance.now();
    const isDoubleTap =
      hitNodeId !== null &&
      hitNodeId === this.lastTapNodeId &&
      now - this.lastTapTime <= 380;

    this.lastTapTime = now;
    this.lastTapNodeId = hitNodeId;

    if (isDoubleTap && hitNodeId && hitSubmeshIdx !== null) {
      const node = this.snapshot.nodes.find((n) => n.id === hitNodeId);
      if (node?.type === 'model' && (node.modelAsset?.meshCount ?? 0) > 1) {
        this.callbacks?.onNodeSelected(hitNodeId, hitSubmeshIdx);
        return;
      }
    }

    this.callbacks?.onNodeSelected(hitNodeId, null);
  }

  private updateSelectionHelper(): void {
    if (!this.outlinePass) return;
    const selectedId = this.snapshot.selectedId;
    if (!selectedId || !this.objectMap.has(selectedId)) {
      this.outlinePass.selectedObjects = [];
      return;
    }
    const obj = this.objectMap.get(selectedId)!;
    if (!obj.visible) {
      this.outlinePass.selectedObjects = [];
      return;
    }

    const node = this.snapshot.nodes.find((n) => n.id === selectedId);
    const subIdx = this.snapshot.selectedSubmeshIndex ?? null;
    const targets: THREE.Object3D[] = [];
    const proxyFallback: THREE.Object3D[] = [];

    obj.traverse((child) => {
      if (!(child as THREE.Mesh).isMesh) return;
      if (child.userData.isProxy) {
        proxyFallback.push(child);
        return;
      }
      if (child.userData.sharesSiblingMaterial && !child.visible) return;
      if (subIdx !== null && node?.type === 'model') {
        if (child.userData.submeshIndex === subIdx) {
          targets.push(child);
        }
      } else {
        targets.push(child);
      }
    });

    this.outlinePass.selectedObjects = targets.length > 0 ? targets : proxyFallback;
  }

  private disposeSceneObjects(): void {
    for (const obj of this.objectMap.values()) {
      this.disposeObjectResources(obj);
    }
    this.objectMap.clear();
    this.lodNodes = [];
    this.sceneRoot.clear();
  }

  private disposeObjectResources(root: THREE.Object3D): void {
    const disposedMaterials = new Set<THREE.Material>();
    root.traverse((child) => {
      if ((child as THREE.Mesh).isMesh || (child as THREE.LineSegments).isLineSegments) {
        const renderable = child as THREE.Mesh | THREE.LineSegments;
        if (!child.userData.sharedGeo && !child.userData.sharedAssetGeo) {
          renderable.geometry?.dispose();
        }
        if (child.userData.sharesSiblingMaterial) return;
        const mats = Array.isArray(renderable.material)
          ? renderable.material
          : [renderable.material];
        for (const m of mats) {
          if (m && !disposedMaterials.has(m)) {
            disposedMaterials.add(m);
            m.dispose();
          }
        }
      }
    });
  }
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}
