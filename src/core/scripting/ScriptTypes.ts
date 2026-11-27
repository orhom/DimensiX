import type { MaterialData, NodeType, PbrTextureSlotKey, Vec3 } from '../scene/SceneNode';

export type ScriptPrimitiveType = 'box' | 'sphere' | 'cylinder' | 'cone' | 'torus' | 'plane';
export type ScriptLightType = 'pointLight' | 'directionalLight' | 'spotLight' | 'areaLight';

export interface ScriptProceduralTexturePayload {
  tempTexId: string;
  name: string;
  width: number;
  height: number;
  rgba: Uint8Array;
}

export type ScriptCommand =
  | {
      type: 'createNode';
      tempId: string;
      nodeType: NodeType;
      name?: string;
      parentTempId?: string | null;
      position?: Partial<Vec3>;
      rotation?: Partial<Vec3>;
      scale?: Partial<Vec3>;
      material?: Partial<MaterialData>;
      light?: {
        color?: string;
        intensity?: number;
        distance?: number;
        width?: number;
        height?: number;
        angle?: number;
        penumbra?: number;
      };
    }
  | {
      type: 'updateTransform';
      targetTempId: string;
      position?: Partial<Vec3>;
      rotation?: Partial<Vec3>;
      scale?: Partial<Vec3>;
    }
  | {
      type: 'updateMaterial';
      targetTempId: string;
      material: Partial<MaterialData>;
    }
  | {
      type: 'assignProceduralTexture';
      targetTempId: string;
      slot: PbrTextureSlotKey;
      tempTexId: string;
    }
  | {
      type: 'deleteNode';
      targetId: string;
    }
  | {
      type: 'clearGenerated';
    };

export interface ScriptLogEntry {
  level: 'info' | 'warn' | 'error';
  message: string;
  timestamp: number;
}

export interface ScriptExecutionResult {
  ok: boolean;
  commands: ScriptCommand[];
  textures: ScriptProceduralTexturePayload[];
  logs: ScriptLogEntry[];
  error?: string;
  durationMs: number;
}

export interface ScriptPreset {
  id: string;
  labelEn: string;
  labelAr: string;
  code: string;
}

export interface SavedUserScript {
  id: string;
  name: string;
  code: string;
  updatedAt: number;
}
