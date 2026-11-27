import type {
  SavedUserScript,
  ScriptCommand,
  ScriptExecutionResult,
  ScriptLogEntry,
  ScriptProceduralTexturePayload,
} from './ScriptTypes';

const SAVED_SCRIPTS_KEY = 'dimensix.userScripts.v1';
export const SCRIPT_TIMEOUT_MS = 2500;
export const SCRIPT_MAX_COMMANDS = 1500;

export function validateScriptCommands(commands: ScriptCommand[]): {
  valid: boolean;
  commands: ScriptCommand[];
  reason?: string;
} {
  if (!Array.isArray(commands)) {
    return { valid: false, commands: [], reason: 'Invalid command payload.' };
  }
  if (commands.length > SCRIPT_MAX_COMMANDS) {
    return {
      valid: false,
      commands: commands.slice(0, SCRIPT_MAX_COMMANDS),
      reason: `Command count exceeded limit (${SCRIPT_MAX_COMMANDS}).`,
    };
  }
  return { valid: true, commands };
}

export class ScriptRunner {
  private activeWorker: Worker | null = null;
  private activeTimer: ReturnType<typeof setTimeout> | null = null;
  private activeReject: ((err: Error) => void) | null = null;

  isRunning(): boolean {
    return this.activeWorker !== null;
  }

  stop(): void {
    if (this.activeTimer !== null) {
      clearTimeout(this.activeTimer);
      this.activeTimer = null;
    }
    if (this.activeWorker) {
      this.activeWorker.terminate();
      this.activeWorker = null;
    }
    if (this.activeReject) {
      const rej = this.activeReject;
      this.activeReject = null;
      rej(new Error('Script execution stopped by user.'));
    }
  }

  async run(code: string, timeoutMs = SCRIPT_TIMEOUT_MS): Promise<ScriptExecutionResult> {
    this.stop();

    const start = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const requestId = `scr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

    return await new Promise<ScriptExecutionResult>((resolve) => {
      let settled = false;
      const finish = (result: ScriptExecutionResult) => {
        if (settled) return;
        settled = true;
        if (this.activeTimer !== null) {
          clearTimeout(this.activeTimer);
          this.activeTimer = null;
        }
        if (this.activeWorker) {
          this.activeWorker.terminate();
          this.activeWorker = null;
        }
        this.activeReject = null;
        resolve(result);
      };

      try {
        const worker = new Worker(
          new URL('./ScriptSandboxWorker.ts', import.meta.url),
          { type: 'module' },
        );
        this.activeWorker = worker;
        this.activeReject = (err) => {
          finish({
            ok: false,
            commands: [],
            textures: [],
            logs: [{ level: 'warn', message: err.message, timestamp: Date.now() }],
            error: err.message,
            durationMs: Math.round(((typeof performance !== 'undefined' ? performance.now() : Date.now()) - start) * 100) / 100,
          });
        };

        this.activeTimer = setTimeout(() => {
          finish({
            ok: false,
            commands: [],
            textures: [],
            logs: [
              {
                level: 'error',
                message: `Script timed out after ${timeoutMs}ms and was terminated.`,
                timestamp: Date.now(),
              },
            ],
            error: `Script timed out after ${timeoutMs}ms.`,
            durationMs: timeoutMs,
          });
        }, timeoutMs);

        worker.onmessage = (
          ev: MessageEvent<{
            requestId: string;
            ok: boolean;
            commands: ScriptCommand[];
            textures: ScriptProceduralTexturePayload[];
            logs: ScriptLogEntry[];
            error?: string;
            durationMs: number;
          }>,
        ) => {
          if (ev.data.requestId !== requestId) return;
          const validated = validateScriptCommands(ev.data.commands);
          if (!validated.valid) {
            finish({
              ok: false,
              commands: [],
              textures: [],
              logs: [
                ...ev.data.logs,
                { level: 'error', message: validated.reason ?? 'Command validation failed', timestamp: Date.now() },
              ],
              error: validated.reason,
              durationMs: ev.data.durationMs,
            });
            return;
          }

          finish({
            ok: ev.data.ok,
            commands: validated.commands,
            textures: ev.data.textures ?? [],
            logs: ev.data.logs ?? [],
            error: ev.data.error,
            durationMs: ev.data.durationMs,
          });
        };

        worker.onerror = (err) => {
          finish({
            ok: false,
            commands: [],
            textures: [],
            logs: [
              {
                level: 'error',
                message: err.message || 'Worker execution error.',
                timestamp: Date.now(),
              },
            ],
            error: err.message || 'Worker execution error.',
            durationMs: Math.round(((typeof performance !== 'undefined' ? performance.now() : Date.now()) - start) * 100) / 100,
          });
        };

        worker.postMessage({ requestId, code });
      } catch (err) {
        finish({
          ok: false,
          commands: [],
          textures: [],
          logs: [
            {
              level: 'error',
              message: err instanceof Error ? err.message : String(err),
              timestamp: Date.now(),
            },
          ],
          error: err instanceof Error ? err.message : String(err),
          durationMs: 0,
        });
      }
    });
  }
}

export function loadSavedUserScripts(): SavedUserScript[] {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return [];
    const raw = window.localStorage.getItem(SAVED_SCRIPTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as SavedUserScript[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveUserScriptToStorage(script: SavedUserScript): SavedUserScript[] {
  const existing = loadSavedUserScripts().filter((s) => s.id !== script.id);
  const next = [script, ...existing].slice(0, 24);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(SAVED_SCRIPTS_KEY, JSON.stringify(next));
    }
  } catch {
    // Ignore storage quota errors
  }
  return next;
}

export function deleteUserScriptFromStorage(id: string): SavedUserScript[] {
  const next = loadSavedUserScripts().filter((s) => s.id !== id);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(SAVED_SCRIPTS_KEY, JSON.stringify(next));
    }
  } catch {
    // Ignore storage quota errors
  }
  return next;
}
