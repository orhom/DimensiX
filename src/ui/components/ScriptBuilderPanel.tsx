import { useState } from 'react';
import { Code2, Eraser, Play, Save, Square, Trash2, Undo2 } from 'lucide-react';
import { BUILTIN_SCRIPT_PRESETS } from '../../core/scripting/ScriptPresets';
import type { ScriptExecutionResult } from '../../core/scripting/ScriptTypes';
import { useEditor } from '../context/EditorContext';

export function ScriptBuilderPanel() {
  const {
    engine,
    settings,
    canUndo,
    savedScripts,
    saveUserScript,
    deleteUserScript,
    t,
  } = useEditor();
  const sp = t.scriptPanel;
  const isAr = settings.language === 'ar';

  const [code, setCode] = useState<string>(() => BUILTIN_SCRIPT_PRESETS[0].code);
  const [scriptName, setScriptName] = useState<string>('');
  const [selectedSavedId, setSelectedSavedId] = useState<string>('');
  const [running, setRunning] = useState<boolean>(false);
  const [lastResult, setLastResult] = useState<ScriptExecutionResult | null>(null);

  const handleRun = async () => {
    setRunning(true);
    try {
      const result = await engine.runScript(code);
      setLastResult(result);
    } finally {
      setRunning(false);
    }
  };

  const handleStop = () => {
    engine.stopScript();
    setRunning(false);
  };

  const handleClear = () => {
    engine.clearScriptGenerated();
  };

  const handleSave = () => {
    const saved = saveUserScript(scriptName || `Script ${savedScripts.length + 1}`, code);
    setSelectedSavedId(saved.id);
    setScriptName('');
  };

  const handleSelectSaved = (id: string) => {
    setSelectedSavedId(id);
    const found = savedScripts.find((s) => s.id === id);
    if (found) {
      setCode(found.code);
    }
  };

  return (
    <div className="flex flex-col h-full min-h-0" data-testid="dimensix-script-panel">
      {/* Header */}
      <div className="px-3 py-2.5 border-b border-white/[0.08] shrink-0">
        <div className="flex items-center gap-2">
          <Code2 className="w-3.5 h-3.5 text-violet-400 shrink-0" aria-hidden="true" />
          <h2 className="text-xs font-semibold text-slate-200 truncate">{sp.title}</h2>
        </div>
        <p className="text-[10px] text-slate-400 mt-0.5 leading-snug">{sp.subtitle}</p>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto dx-scroll p-3 space-y-3">
        {/* Builtin Presets */}
        <div className="space-y-1.5">
          <span className="block text-[11px] font-medium text-slate-400">{sp.presetsLabel}</span>
          <div className="grid grid-cols-1 gap-1.5">
            {BUILTIN_SCRIPT_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                data-testid={`script-preset-${preset.id}`}
                onClick={() => setCode(preset.code)}
                className="min-h-[32px] px-2.5 py-1 rounded-lg bg-[#0B0E17] hover:bg-violet-600/20 border border-white/[0.08] hover:border-violet-500/40 text-start text-[11px] font-medium text-slate-200 transition-colors truncate"
              >
                {isAr ? preset.labelAr : preset.labelEn}
              </button>
            ))}
          </div>
        </div>

        {/* Save & Load User Scripts */}
        <div className="space-y-1.5 pt-2 border-t border-white/[0.06]">
          <span className="block text-[11px] font-medium text-slate-400">
            {sp.savedScriptsLabel}
          </span>
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={scriptName}
              onChange={(e) => setScriptName(e.target.value)}
              placeholder={sp.scriptNamePlaceholder}
              className="flex-1 min-w-0 h-8 px-2 rounded-lg bg-[#0B0E17] border border-white/[0.08] text-[11px] text-white placeholder:text-slate-600 focus:outline-none focus:border-violet-500"
            />
            <button
              type="button"
              onClick={handleSave}
              data-testid="script-save-btn"
              className="min-h-[32px] px-2.5 rounded-lg bg-violet-600/25 hover:bg-violet-600/40 border border-violet-500/35 text-[11px] font-medium text-violet-100 flex items-center gap-1 shrink-0"
            >
              <Save className="w-3 h-3" aria-hidden="true" />
              <span>{sp.saveScript}</span>
            </button>
          </div>

          {savedScripts.length > 0 && (
            <div className="flex items-center gap-1.5">
              <select
                value={selectedSavedId}
                onChange={(e) => handleSelectSaved(e.target.value)}
                aria-label={sp.savedScriptsLabel}
                className="flex-1 min-w-0 h-8 px-2 rounded-lg bg-[#0B0E17] border border-white/[0.08] text-[11px] text-slate-200 focus:outline-none focus:border-cyan-500"
              >
                <option value="">-- {sp.savedScriptsLabel} --</option>
                {savedScripts.map((scr) => (
                  <option key={scr.id} value={scr.id}>
                    {scr.name}
                  </option>
                ))}
              </select>
              {selectedSavedId && (
                <button
                  type="button"
                  onClick={() => {
                    deleteUserScript(selectedSavedId);
                    setSelectedSavedId('');
                  }}
                  aria-label={t.delete}
                  className="min-h-[32px] min-w-[32px] rounded-lg bg-red-500/10 hover:bg-red-500/20 border border-red-500/25 text-red-300 flex items-center justify-center shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
          )}
        </div>

        {/* Code Editor */}
        <div>
          <textarea
            dir="ltr"
            spellCheck={false}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            data-testid="script-code-editor"
            rows={10}
            className="w-full p-2.5 rounded-xl bg-[#07090F] border border-white/[0.1] text-[11px] leading-relaxed font-mono text-cyan-100 focus:outline-none focus:border-cyan-500 resize-y dx-scroll"
          />
        </div>

        {/* Action Bar */}
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            disabled={running}
            onClick={() => void handleRun()}
            data-testid="script-run-btn"
            className="min-h-[36px] px-3 rounded-xl bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-xs font-semibold text-white flex items-center justify-center gap-1.5 transition-colors"
          >
            <Play className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{running ? sp.running : sp.run}</span>
          </button>

          {running ? (
            <button
              type="button"
              onClick={handleStop}
              data-testid="script-stop-btn"
              className="min-h-[36px] px-3 rounded-xl bg-rose-600/85 hover:bg-rose-500 text-xs font-semibold text-white flex items-center justify-center gap-1.5 transition-colors"
            >
              <Square className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{sp.stop}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={handleClear}
              data-testid="script-clear-btn"
              className="min-h-[36px] px-3 rounded-xl bg-[#0B0E17] hover:bg-white/[0.06] border border-white/[0.1] text-xs font-medium text-slate-200 flex items-center justify-center gap-1.5 transition-colors"
            >
              <Eraser className="w-3.5 h-3.5 text-amber-300" aria-hidden="true" />
              <span className="truncate">{sp.clearGenerated}</span>
            </button>
          )}
        </div>

        <button
          type="button"
          disabled={!canUndo}
          onClick={() => engine.undo()}
          data-testid="script-undo-btn"
          className="w-full min-h-[32px] px-3 rounded-lg bg-[#0B0E17] hover:bg-white/[0.06] border border-white/[0.08] disabled:opacity-40 text-[11px] text-slate-300 flex items-center justify-center gap-1.5 transition-colors"
        >
          <Undo2 className="w-3.5 h-3.5 text-violet-300" aria-hidden="true" />
          <span>{sp.undoBatch}</span>
        </button>

        {/* Execution Output & Logs */}
        <div className="pt-2 border-t border-white/[0.06] space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-slate-400">{sp.logsTitle}</span>
            {lastResult && (
              <span
                className="text-[10px] font-mono tabular-nums text-slate-400"
                dir="ltr"
                data-testid="script-status-summary"
              >
                {lastResult.commands.length} {sp.commandsLabel} · {lastResult.durationMs.toFixed(1)}ms
              </span>
            )}
          </div>

          <div
            className="rounded-xl bg-[#07090F] border border-white/[0.08] p-2.5 max-h-36 overflow-y-auto dx-scroll space-y-1"
            data-testid="script-log-output"
          >
            {lastResult?.error && (
              <p className="text-[11px] font-mono text-rose-400 break-words" dir="ltr">
                Error: {lastResult.error}
              </p>
            )}
            {lastResult && lastResult.logs.length > 0 ? (
              lastResult.logs.map((entry, idx) => (
                <p
                  key={`${entry.timestamp}_${idx}`}
                  dir="ltr"
                  className={`text-[11px] font-mono break-words ${
                    entry.level === 'error'
                      ? 'text-rose-400'
                      : entry.level === 'warn'
                        ? 'text-amber-300'
                        : 'text-emerald-300'
                  }`}
                >
                  {entry.message}
                </p>
              ))
            ) : !lastResult?.error ? (
              <p className="text-[11px] text-slate-500">{sp.emptyLog}</p>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
