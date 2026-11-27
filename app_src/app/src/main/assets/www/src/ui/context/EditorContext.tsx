import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import type { CameraMode } from '../../core/camera/CameraController';
import { EditorEngine } from '../../core/editor/EditorEngine';
import { getTranslations, type TranslationStrings } from '../../core/i18n/translations';
import type { PerformanceMetricsSnapshot } from '../../core/profiling/PerformanceProfiler';
import type { DimensiXProject, EditorSettings } from '../../core/project/ProjectTypes';
import type { PathTracerStatus, TransformMode } from '../../core/rendering/IRenderEngine';
import type { RenderSettings } from '../../core/rendering/RenderSettings';
import type { SceneNode, SceneSnapshot } from '../../core/scene/SceneNode';
import type { SavedUserScript } from '../../core/scripting/ScriptTypes';
import type { WorldSettings } from '../../core/world/WorldSettings';

const SAVED_SCRIPTS_STORAGE_KEY = 'dimensix.userScripts.v1';

function loadSavedScripts(): SavedUserScript[] {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return [];
    const raw = window.localStorage.getItem(SAVED_SCRIPTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function persistSavedScripts(list: SavedUserScript[]): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(SAVED_SCRIPTS_STORAGE_KEY, JSON.stringify(list));
    }
  } catch {
    // Ignore storage quota errors
  }
}

interface EditorContextValue {
  engine: EditorEngine;
  snapshot: SceneSnapshot;
  selectedNode: SceneNode | null;
  selectedSubmeshIndex: number | null;
  project: DimensiXProject;
  settings: EditorSettings;
  renderSettings: RenderSettings;
  worldSettings: WorldSettings;
  transformMode: TransformMode;
  cameraMode: CameraMode;
  activeEngineId: string;
  pathTracerStatus: PathTracerStatus | null;
  performanceMetrics: PerformanceMetricsSnapshot;
  textureRevision: number;
  savedScripts: SavedUserScript[];
  saveUserScript: (name: string, code: string) => SavedUserScript;
  deleteUserScript: (id: string) => void;
  importError: string | null;
  clearImportError: () => void;
  canUndo: boolean;
  canRedo: boolean;
  isDirty: boolean;
  lastSavedAt: number | null;
  t: TranslationStrings;
}

const EditorContext = createContext<EditorContextValue | null>(null);

export function EditorProvider({ children }: { children: React.ReactNode }) {
  const engine = useMemo(() => new EditorEngine(), []);

  const [snapshot, setSnapshot] = useState<SceneSnapshot>(() => engine.getSnapshot());
  const [selectedNode, setSelectedNode] = useState<SceneNode | null>(() => engine.getSelectedNode());
  const [selectedSubmeshIndex, setSelectedSubmeshIndex] = useState<number | null>(() =>
    engine.getSelectedSubmeshIndex(),
  );
  const [project, setProject] = useState<DimensiXProject>(() => engine.getActiveProject());
  const [settings, setSettings] = useState<EditorSettings>(() => engine.getSettings());
  const [renderSettings, setRenderSettings] = useState<RenderSettings>(() =>
    engine.getRenderSettings(),
  );
  const [worldSettings, setWorldSettings] = useState<WorldSettings>(() =>
    engine.getWorldSettings(),
  );
  const [transformMode, setTransformMode] = useState<TransformMode>(() => engine.getTransformMode());
  const [cameraMode, setCameraMode] = useState<CameraMode>(() => engine.getCameraMode());
  const [activeEngineId, setActiveEngineId] = useState<string>(() => engine.getActiveEngineId());
  const [pathTracerStatus, setPathTracerStatus] = useState<PathTracerStatus | null>(() =>
    engine.getPathTracerStatus(),
  );
  const [performanceMetrics, setPerformanceMetrics] = useState<PerformanceMetricsSnapshot>(() =>
    engine.profiler.getSnapshot(),
  );
  const [textureRevision, setTextureRevision] = useState<number>(() =>
    engine.textureRegistry.getRevision(),
  );
  const [savedScripts, setSavedScripts] = useState<SavedUserScript[]>(() => loadSavedScripts());
  const [importError, setImportError] = useState<string | null>(null);
  const [canUndo, setCanUndo] = useState<boolean>(() => engine.canUndo());
  const [canRedo, setCanRedo] = useState<boolean>(() => engine.canRedo());
  const [isDirty, setIsDirty] = useState<boolean>(() => engine.getIsDirty());
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(() => engine.getLastSavedAt());

  useEffect(() => {
    const unsubScene = engine.events.on('scene:changed', ({ snapshot: next }) => {
      setSnapshot(next);
      setSelectedNode(engine.getSelectedNode());
      setSelectedSubmeshIndex(engine.getSelectedSubmeshIndex());
    });

    const unsubSelection = engine.events.on(
      'selection:changed',
      ({ node, selectedSubmeshIndex: nextSub }) => {
        setSnapshot(engine.getSnapshot());
        setSelectedNode(node);
        setSelectedSubmeshIndex(nextSub ?? null);
      },
    );

    const unsubUpdated = engine.events.on('node:updated', ({ node }) => {
      setSnapshot(engine.getSnapshot());
      if (engine.getSelectedNode()?.id === node.id) {
        setSelectedNode(node);
      }
    });

    const unsubHistory = engine.events.on('history:changed', ({ canUndo: u, canRedo: r }) => {
      setCanUndo(u);
      setCanRedo(r);
    });

    const unsubMode = engine.events.on('viewport:transformModeChanged', ({ mode }) => {
      setTransformMode(mode);
    });

    const unsubCameraMode = engine.events.on('camera:modeChanged', ({ mode }) => {
      setCameraMode(mode);
    });

    const unsubLoaded = engine.events.on('project:loaded', ({ project: nextProject }) => {
      setProject(nextProject);
      setLastSavedAt(nextProject.updatedAt);
    });

    const unsubSaved = engine.events.on('project:saved', ({ project: savedProject, savedAt }) => {
      setProject(savedProject);
      setLastSavedAt(savedAt);
    });

    const unsubDirty = engine.events.on('project:dirtyChanged', ({ isDirty: dirty }) => {
      setIsDirty(dirty);
    });

    const unsubSettings = engine.events.on('settings:changed', ({ settings: nextSettings }) => {
      setSettings(nextSettings);
      setActiveEngineId(nextSettings.activeEngineId);
    });

    const unsubRenderSettings = engine.events.on(
      'renderSettings:changed',
      ({ renderSettings: nextRender }) => {
        setRenderSettings(nextRender);
      },
    );

    const unsubWorldSettings = engine.events.on(
      'worldSettings:changed',
      ({ worldSettings: nextWorld }) => {
        setWorldSettings(nextWorld);
      },
    );

    const unsubEngineChanged = engine.events.on('engine:changed', ({ engineId }) => {
      setActiveEngineId(engineId);
      if (engineId !== 'dimensix-path-tracer') {
        setPathTracerStatus(null);
      }
    });

    const unsubPtStatus = engine.events.on('pathtracer:status', (status) => {
      setPathTracerStatus(status);
    });

    const unsubTextures = engine.events.on('textures:changed', ({ revision }) => {
      setTextureRevision(revision);
    });

    const unsubProfiler = engine.profiler.subscribe((metrics) => {
      setPerformanceMetrics(metrics);
    });

    const unsubImportError = engine.events.on('model:importError', ({ message }) => {
      setImportError(message);
    });

    return () => {
      unsubScene();
      unsubSelection();
      unsubUpdated();
      unsubHistory();
      unsubMode();
      unsubCameraMode();
      unsubLoaded();
      unsubSaved();
      unsubDirty();
      unsubSettings();
      unsubRenderSettings();
      unsubWorldSettings();
      unsubEngineChanged();
      unsubPtStatus();
      unsubTextures();
      unsubProfiler();
      unsubImportError();
    };
  }, [engine]);

  // Sync document lang & dir with active language setting
  useEffect(() => {
    document.documentElement.lang = settings.language;
    document.documentElement.dir = settings.language === 'ar' ? 'rtl' : 'ltr';
  }, [settings.language]);

  const saveUserScript = (name: string, code: string): SavedUserScript => {
    const cleanName = name.trim() || `Script ${savedScripts.length + 1}`;
    const entry: SavedUserScript = {
      id: `scr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: cleanName,
      code,
      updatedAt: Date.now(),
    };
    const next = [entry, ...savedScripts.filter((s) => s.name !== cleanName)].slice(0, 24);
    setSavedScripts(next);
    persistSavedScripts(next);
    return entry;
  };

  const deleteUserScript = (id: string) => {
    const next = savedScripts.filter((s) => s.id !== id);
    setSavedScripts(next);
    persistSavedScripts(next);
  };

  const t = useMemo(() => getTranslations(settings.language), [settings.language]);

  const value: EditorContextValue = {
    engine,
    snapshot,
    selectedNode,
    selectedSubmeshIndex,
    project,
    settings,
    renderSettings,
    worldSettings,
    transformMode,
    cameraMode,
    activeEngineId,
    pathTracerStatus,
    performanceMetrics,
    textureRevision,
    savedScripts,
    saveUserScript,
    deleteUserScript,
    importError,
    clearImportError: () => setImportError(null),
    canUndo,
    canRedo,
    isDirty,
    lastSavedAt,
    t,
  };

  return <EditorContext.Provider value={value}>{children}</EditorContext.Provider>;
}

export function useEditor(): EditorContextValue {
  const ctx = useContext(EditorContext);
  if (!ctx) {
    throw new Error('useEditor must be used inside EditorProvider');
  }
  return ctx;
}
