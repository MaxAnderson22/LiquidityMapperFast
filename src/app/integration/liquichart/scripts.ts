import type { Store } from '../../store.ts';
import type { ScriptPane } from '../../panes/script-pane.ts';
import { SCRIPT_BARS } from '../../script/bars.ts';
import { MAX_FILE_CHARS, MAX_NAME, MAX_SCRIPTS, MAX_SOURCE_CHARS, ROW_DEFAULT, SCRIPT_API,
  cleanName, exportFile, importText, mergeScripts, newId, readOptions, readScript, type OptionValue, type ScriptRecord } from '../../script/records.ts';
import { newestOf } from '../../script/protocol.ts';
import { errorText } from '../../script/messages.ts';

export const SCRIPT_COMMANDS = ['get_scripts', 'script_get', 'script_select', 'script_new', 'script_edit', 'script_duplicate',
  'script_set_draft', 'script_discard_draft', 'script_validate', 'script_try', 'script_save', 'script_set_active',
  'script_move', 'script_rename', 'script_delete', 'script_preview', 'script_open_editor', 'script_open_panel',
  'script_set_bars', 'script_import_prepare', 'script_import_commit', 'script_export'] as const;
export type ScriptCommand = typeof SCRIPT_COMMANDS[number];
export const isScriptCommand = (value: unknown): value is ScriptCommand =>
  typeof value === 'string' && (SCRIPT_COMMANDS as readonly string[]).includes(value);

interface Draft { id: string | null; name: string; source: string; options: Record<string, OptionValue>; place: 'pane' | 'map'; base: string | null; api?: number }
interface PendingImport { token: string; base: string; list: ScriptRecord[]; added: number; replaced: number; skipped: number }
export interface ScriptBridgeResult {
  scripts?: Record<string, unknown>;
  scriptResult?: Record<string, unknown>;
  scriptFile?: string;
  error?: { code: string; message: string };
}
const fail = (code: string): ScriptBridgeResult => ({ error: { code, message: code } });
const text = (value: unknown, max: number): value is string => typeof value === 'string' && value.length <= max;
const signature = (list: readonly ScriptRecord[]): string => JSON.stringify(list);

/** The bridge only passes source to ScriptPane's parser and bounded worker. It never evaluates JavaScript. */
export class ScriptsBridge {
  #selected: string | null = null;
  #draft: Draft | null = null;
  #preview: string | null = null;
  #import: PendingImport | null = null;
  #writing = false;
  constructor(private readonly store: Store, readonly pane: ScriptPane, private readonly changed: () => void) {
    pane.onRecordsChanged = () => {
      if (this.#selected && !pane.records.some(r => r.id === this.#selected)) this.#selected = null;
      if (this.#draft?.id && !pane.records.some(r => r.id === this.#draft?.id)) this.#draft = null;
      if (!this.#writing) this.#draft = null;
      this.#import = null;
      changed();
    };
    pane.onEditorChanged = () => { if (pane.editing && pane.editing !== '+new') this.#selected = pane.editing; changed(); };
  }

  state(): Record<string, unknown> {
    const records = this.pane.records, selected = records.find(r => r.id === this.#selected) ?? null;
    return {
      available: true, selected: selected?.id ?? null,
      records: records.map((r, index) => {
        const result = this.pane.resultOf(r.id);
        return { id: r.id, name: r.name, index, on: r.on, hidden: !!r.hidden, place: r.place, api: r.api,
          status: !r.on ? 'off' : !this.pane.running ? 'waiting' : !result ? 'running' : result.ok ? 'ready' : 'error',
          warnings: this.pane.warningsOf(r.id).length + (result?.ok ? result.warnings.length : 0) };
      }),
      draft: this.#draft ? { id: this.#draft.id, name: this.#draft.name, source: this.#draft.source,
        options: this.#draft.options, place: this.#draft.place } : null,
      preview: this.#preview, editor: { editing: this.pane.editing, unsaved: this.pane.editorUnsaved },
      bars: this.pane.bars, barsOptions: SCRIPT_BARS, running: this.pane.running,
      importReady: this.#import ? { token: this.#import.token, added: this.#import.added,
        replaced: this.#import.replaced, skipped: this.#import.skipped } : null,
      limits: { scripts: MAX_SCRIPTS, name: MAX_NAME, source: MAX_SOURCE_CHARS, file: MAX_FILE_CHARS },
    };
  }

  #answer(scriptResult?: Record<string, unknown>): ScriptBridgeResult {
    this.changed();
    return { scripts: this.state(), ...(scriptResult ? { scriptResult } : {}) };
  }
  #record(id: unknown): ScriptRecord | null { return typeof id === 'string' ? this.pane.records.find(r => r.id === id) ?? null : null; }
  #keep(list: ScriptRecord[]): ScriptBridgeResult {
    this.#writing = true;
    let saved: boolean;
    try { saved = this.pane.setRecords(list); } finally { this.#writing = false; }
    return saved ? this.#answer({ persisted: true }) : { ...fail('storage_unavailable'), scripts: this.state(), scriptResult: { persisted: false } };
  }
  #draftFor(r: ScriptRecord | null, duplicate = false): void {
    this.#draft = { id: duplicate ? null : r?.id ?? null, name: duplicate && r ? cleanName(`${r.name} copy`) ?? r.name : r?.name ?? '',
      source: r?.source ?? '', options: r ? { ...r.options } : {}, place: r?.place ?? 'pane', base: r && !duplicate ? JSON.stringify(r) : null,
      api: r?.api ?? SCRIPT_API };
    if (r) this.#selected = r.id;
  }
  async run(command: ScriptCommand, p: Record<string, unknown>): Promise<ScriptBridgeResult> {
    if (command === 'get_scripts') return { scripts: this.state() };
    if (command === 'script_get') {
      const r = this.#record(p.id);
      return r ? { scripts: this.state(), scriptResult: { record: r } } : fail('unknown_script');
    }
    if (command === 'script_open_panel') { this.pane.showPanel(); return this.#answer(); }
    if (command === 'script_select') {
      if (!this.#record(p.id)) return fail('unknown_script');
      this.#selected = p.id as string; return this.#answer();
    }
    if (command === 'script_new' || command === 'script_edit' || command === 'script_duplicate') {
      if (this.pane.editing) return fail('editor_open');
      const r = command === 'script_new' ? null : this.#record(p.id);
      if (command !== 'script_new' && !r) return fail('unknown_script');
      if (command !== 'script_edit' && this.pane.records.length >= MAX_SCRIPTS) return fail('script_limit');
      this.#draftFor(r, command === 'script_duplicate');
      return this.#answer({ stage: 'draft' });
    }
    if (command === 'script_set_draft') {
      if (!this.#draft) return fail('no_draft');
      if (p.name !== undefined && !text(p.name, MAX_NAME)) return fail('invalid_name');
      if (p.source !== undefined && !text(p.source, MAX_SOURCE_CHARS)) return fail('invalid_source');
      if (p.place !== undefined && p.place !== 'pane' && p.place !== 'map') return fail('invalid_place');
      if (p.options !== undefined && (!p.options || typeof p.options !== 'object' || Array.isArray(p.options))) return fail('invalid_options');
      this.#draft = { ...this.#draft, ...(p.name !== undefined ? { name: p.name as string } : {}),
        ...(p.source !== undefined ? { source: (p.source as string).replace(/\r\n?/g, '\n') } : {}),
        ...(p.place !== undefined ? { place: p.place as 'pane' | 'map' } : {}),
        ...(p.options !== undefined ? { options: readOptions(p.options) } : {}) };
      return this.#answer({ stage: 'draft' });
    }
    if (command === 'script_discard_draft') { this.#draft = null; return this.#answer({ stage: 'discarded' }); }
    if (command === 'script_open_editor') {
      if (this.pane.editorUnsaved) return fail('editor_unsaved');
      const r = p.id !== undefined ? this.#record(p.id) : null;
      if (p.id !== undefined && !r) return fail('unknown_script');
      if (r) { this.#selected = r.id; this.pane.openScript(r.id, this.pane.panelAnchor(), true); }
      else {
        const d = this.#draft ?? { id: null, name: '', source: '', options: {}, place: 'pane' as const, base: null };
        const shown = this.pane.proposeScript({ id: d.id ?? undefined, name: d.name, source: d.source, options: d.options, place: d.place, fromDesktop: true });
        if (shown !== 'shown') return fail(shown);
      }
      if (this.pane.editing !== (r?.id ?? '+new')) return fail('editor_not_confirmed');
      return this.#answer({ editor: 'opened' });
    }
    if (command === 'script_validate' || command === 'script_try') {
      const r = p.id === undefined ? null : this.#record(p.id);
      if (p.id !== undefined && !r) return fail('unknown_script');
      const d = r ? { source: r.source, options: r.options, api: r.api } : this.#draft;
      if (!d) return fail('no_draft');
      if (d.api !== undefined && d.api > SCRIPT_API) return fail('newer_script_api');
      if (command === 'script_validate') {
        const a = this.pane.analysisOf({ id: r?.id ?? 'draft', name: r?.name ?? 'Draft', source: d.source,
          options: d.options, on: false, api: SCRIPT_API, height: ROW_DEFAULT, place: r?.place ?? this.#draft?.place ?? 'pane' });
        return this.#answer('program' in a ? { stage: 'validated', ok: true, warnings: a.warnings.map(w => w.code) } :
          { stage: 'validated', ok: false, error: { code: a.code, line: a.line, col: a.col, text: errorText(a) } });
      }
      if (!text(d.source, MAX_SOURCE_CHARS) || !d.source.trim()) return fail('invalid_source');
      const trial = await this.pane.tryScript(d.source, d.options);
      if (trial === 'busy') return fail('trial_busy');
      if (trial === null) return fail('candles_unavailable');
      return this.#answer(trial.result.ok ? { stage: 'trial', ok: true, candles: trial.candles,
        plots: trial.result.plots.map(plot => ({ title: plot.title, kind: plot.kind,
          newest: newestOf(plot, trial.candles).map(n => Number.isFinite(n) ? n : null) })),
        warnings: [...trial.warnings, ...trial.result.warnings].map(w => w.code) } :
        { stage: 'trial', ok: false, error: { code: trial.result.error.code, line: trial.result.error.line,
          col: trial.result.error.col, text: errorText(trial.result.error) }, warnings: trial.warnings.map(w => w.code) });
    }
    if (command === 'script_save') {
      const d = this.#draft;
      if (!d || !cleanName(d.name) || !d.source.trim() || d.source.length > MAX_SOURCE_CHARS) return fail('invalid_draft');
      if (this.pane.editing) return fail('editor_open');
      const a = this.pane.analysisOf({ id: d.id ?? 'draft', name: d.name, source: d.source, options: d.options,
        on: false, api: SCRIPT_API, height: ROW_DEFAULT, place: d.place });
      if (!('program' in a)) return { ...fail('validation_failed'), scriptResult: { error: { code: a.code, line: a.line, col: a.col, text: errorText(a) } } };
      const current = d.id ? this.#record(d.id) : null;
      if (d.id && (!current || JSON.stringify(current) !== d.base)) return fail('stale_draft');
      if (!current && this.pane.records.length >= MAX_SCRIPTS) return fail('script_limit');
      let id = current?.id ?? newId(d.name);
      while (!current && this.#record(id)) id = newId(d.name);
      const record = readScript({ id, name: d.name, source: d.source, options: d.options,
        on: false, api: current?.api ?? SCRIPT_API, height: current?.height ?? ROW_DEFAULT, place: d.place });
      if (!record) return fail('invalid_draft');
      const list = current ? this.pane.records.map(r => r.id === current.id ? record : r) : [...this.pane.records, record];
      this.#selected = id;
      const saved = this.#keep(list);
      if (!saved.error) { this.#draft = null; this.changed(); }
      return { ...saved, scripts: this.state(), scriptResult: { stage: 'saved', id, persisted: !saved.error, active: record.on } };
    }
    if (command === 'script_set_active' || command === 'script_move' || command === 'script_rename' || command === 'script_delete') {
      const r = this.#record(p.id);
      if (!r) return fail('unknown_script');
      if (this.pane.editorUnsaved) return fail('editor_unsaved');
      if (command === 'script_set_active') {
        if (typeof p.active !== 'boolean') return fail('invalid_active');
        const out = this.#keep(this.pane.records.map(x => x.id === r.id ? { ...x, on: p.active as boolean } : x));
        if (!out.error && p.active) this.pane.showScripts();
        return { ...out, scripts: this.state() };
      }
      if (command === 'script_move') {
        if (p.direction !== 'up' && p.direction !== 'down') return fail('invalid_direction');
        const list = [...this.pane.records], at = list.findIndex(x => x.id === r.id), target = at + (p.direction === 'up' ? -1 : 1);
        if (target < 0 || target >= list.length) return fail('edge_of_order');
        [list[at], list[target]] = [list[target]!, list[at]!];
        return this.#keep(list);
      }
      if (command === 'script_rename') {
        if (this.pane.editing === r.id) return fail('editor_open');
        if (!text(p.name, MAX_NAME) || cleanName(p.name) !== p.name) return fail('invalid_name');
        return this.#keep(this.pane.records.map(x => x.id === r.id ? { ...x, name: p.name as string } : x));
      }
      if (this.pane.editing === r.id) return fail('editor_open');
      if (p.confirm !== true || p.name !== r.name) return fail('delete_confirmation_required');
      if (this.#selected === r.id) this.#selected = null;
      return this.#keep(this.pane.records.filter(x => x.id !== r.id));
    }
    if (command === 'script_preview') {
      if (p.id !== null && p.id !== undefined && !this.#record(p.id)) return fail('unknown_script');
      this.#preview = typeof p.id === 'string' ? p.id : null;
      this.pane.preview(this.#preview ? `rec:${this.#preview}` : null);
      return this.#answer({ preview: this.#preview });
    }
    if (command === 'script_set_bars') {
      if (typeof p.value !== 'number' || !SCRIPT_BARS.includes(p.value)) return fail('invalid_bars');
      this.pane.setBars(p.value);
      return this.pane.bars === p.value ? this.#answer() : fail('not_confirmed');
    }
    if (command === 'script_import_prepare') {
      if (!text(p.text, MAX_FILE_CHARS)) return fail('invalid_file');
      const read = importText(p.text, text(p.name, MAX_NAME) ? p.name : 'Imported script');
      if ('error' in read) return fail(`import_${read.error}`);
      const merged = mergeScripts(this.pane.records, read.scripts.map(r => ({ ...r, on: false })));
      if (!merged.added && !merged.replaced) return fail('script_limit');
      this.#import = { token: newId('import'), base: signature(this.pane.records), ...merged };
      return this.#answer({ stage: 'import_preview', token: this.#import.token,
        added: merged.added, replaced: merged.replaced, skipped: merged.skipped });
    }
    if (command === 'script_import_commit') {
      if (!this.#import || p.token !== this.#import.token) return fail('import_not_prepared');
      if (this.pane.editing || signature(this.pane.records) !== this.#import.base) return fail('import_stale');
      const pending = this.#import; this.#import = null;
      const result = this.#keep(pending.list);
      return { ...result, scriptResult: { stage: 'imported', added: pending.added, replaced: pending.replaced,
        skipped: pending.skipped, persisted: !result.error } };
    }
    if (command === 'script_export') return { scripts: this.state(), scriptFile: exportFile(this.pane.records),
      scriptResult: { stage: 'exported', count: this.pane.records.length } };
    return fail('unknown_command');
  }
}
