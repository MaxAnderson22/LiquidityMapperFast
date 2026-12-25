import { CVD_SPANS, RANK_WINDOWS, HERO_SCALES, readCvd, type CvdSettings } from '../../cvd/settings.ts';
import { HEIGHT_MODES } from '../../cvd/layout.ts';
import { spanOnPhone } from '../../cvd/hero.ts';
import { depthSetupOf } from '../../depth-setup.ts';
import { depthCopyId, type DepthPaneId } from '../../depth-copies.ts';
import { LENS_KINDS, LENS_MAX, presetMenu, readDepthSettings, type DepthSettings } from '../../depth-settings.ts';
import { isPhone } from '../../device.ts';
import { liqLevelsUrl } from '../../liq-url.ts';
import type { CvdPane } from '../../panes/cvd-pane.ts';
import type { LadderPane } from '../../panes/ladder-pane.ts';
import { CUE_LOOKS, HEAT_KINDS, SENSES, readLadderCues } from '../../panes/ladder-cue-settings.ts';
import { readPullWindow } from '../../panes/pull-stack.ts';
import { panelSwitchOn, setPanelSwitch } from '../../sound/panel.ts';
import { LADDER_CURVES, type Store } from '../../store.ts';
import type { Positions } from '../../positions/positions.ts';
import { internalSettingsOf, setInternalSetting, type InternalSettingsState, type InternalBlock } from './internal-settings.ts';

export const PANEL_SETTING_COMMANDS = ['get_panel_settings', 'set_flow_setting', 'set_book_setting', 'set_depth_setting',
  'set_remaining_panel_setting', 'set_tool_setting', 'set_alert_setting'] as const;
export type PanelSettingCommand = typeof PANEL_SETTING_COMMANDS[number];
export const isPanelSettingCommand = (value: unknown): value is PanelSettingCommand =>
  typeof value === 'string' && (PANEL_SETTING_COMMANDS as readonly string[]).includes(value);

export type SettingValue = string | number | boolean;
export interface SettingControl {
  field: string; value: SettingValue; kind: 'choice' | 'toggle' | 'number'; available: boolean;
  options?: readonly SettingValue[]; min?: number; max?: number; step?: number; effective?: SettingValue;
}
export interface SettingSection { id: string; available: boolean; reason?: string; controls: SettingControl[] }
export interface PanelSettingsState extends InternalSettingsState { flow: SettingSection; book: SettingSection; depth: { panes: SettingSection[] } }
export interface PanelSettingsResult { panelSettings?: PanelSettingsState; error?: { code: string; message: string } }
export interface PanelSettingsContext { cvd: CvdPane; ladder: LadderPane; positions: Positions | null }

const fail = (code: string): PanelSettingsResult => ({ error: { code, message: code } });
const oneOf = <T extends string | number>(options: readonly T[], value: unknown): value is T => options.includes(value as T);
const int = (value: unknown, min: number, max: number): value is number => typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
const choice = (field: string, value: SettingValue, options: readonly SettingValue[], available: boolean): SettingControl => ({ field, value, kind: 'choice', options, available });
const toggle = (field: string, value: boolean, available: boolean): SettingControl => ({ field, value, kind: 'toggle', available });
const number = (field: string, value: number, min: number, max: number, step: number, available: boolean): SettingControl => ({ field, value, kind: 'number', min, max, step, available });

function flowOf(store: Store, c: PanelSettingsContext): SettingSection {
  const s = store.state, f = s.cvd, view = c.cvd.activeView;
  const available = s.show.cvd && view !== 'trades', venue = available && view === 'flow', lines = available && view === 'sizes';
  const strip = available && (view === 'sizes' || !isPhone());
  return { id: 'flow', available, ...(!available ? { reason: !s.show.cvd ? 'panel_closed' : 'tape_view' } : {}), controls: [
    { ...choice('span', f.span, CVD_SPANS, available), effective: isPhone() ? spanOnPhone(f.span) : f.span }, choice('rank', f.rank, RANK_WINDOWS, available),
    number('top', f.top, 0, 32, 1, venue), choice('heights', f.heights, HEIGHT_MODES, venue),
    toggle('auto', f.auto, venue), number('refreshMin', f.refreshMin, 1, 60, 1, venue),
    toggle('quietFlag', f.quietFlag, venue), toggle('rebase', f.rebase, venue), toggle('bursts', f.bursts, venue),
    toggle('strip', f.strip, strip), toggle('stripSmall', f.stripSmall, strip), toggle('stripBlink', f.stripBlink, strip),
    choice('scale', f.scale, HERO_SCALES, venue && isPhone()),
  ] };
}

function bookOf(store: Store, c: PanelSettingsContext): SettingSection {
  const s = store.state, available = s.show.book, cues = s.ladderCues;
  const grouping = c.ladder.effectiveGrouping();
  return { id: 'book', available, ...(!available ? { reason: 'panel_closed' } : {}), controls: [
    choice('mode', s.ladderMode, ['aggregated', 'single', 'compact'], available),
    choice('show', s.ladderShow, ['both', 'levels', 'cumulative'], available),
    choice('grouping', grouping, ['auto', ...c.ladder.groupingOptions()], available),
    choice('curves', s.ladderCurves, LADDER_CURVES, available && s.ladderMode === 'compact'),
    choice('pullStack', s.pullStack, [0, 15, 60, 300], available),
    choice('cueLook', cues.look, CUE_LOOKS, available), choice('cueSense', cues.sense, SENSES, available),
    toggle('cueContact', cues.contact, available), choice('cueHeat', cues.heat, HEAT_KINDS, available),
    toggle('mirror', s.show.mirror, available),
  ] };
}

function depthSection(store: Store, id: DepthPaneId): SettingSection {
  const s = store.state, first = id === 'depth', exists = first || s.depthCopies.some(copy => depthCopyId(copy.n) === id);
  const available = exists && s.show.depth && (first ? s.depthFirst || isPhone() : !isPhone());
  const setup = depthSetupOf(store, id), source = setup.source(), bands = setup.bands(source);
  return { id, available, ...(!available ? { reason: !exists ? 'pane_missing' : 'panel_closed' } : {}), controls: [
    choice('source', source, liqLevelsUrl() ? ['book', 'liq'] : ['book'], available),
    choice('preset', bands.preset, presetMenu(source, bands.preset), available),
    choice('scale', bands.scale, ['linear', 'detail'], available), toggle('table', bands.table, available),
    toggle('lens', bands.lens, available), choice('lensKind', bands.lensKind, LENS_KINDS, available && bands.lens),
    number('lensStrength', bands.lensStrength, 0, LENS_MAX, 0.05, available && bands.lens),
    ...(first ? [toggle('sound', panelSwitchOn(store, 'depthPane'), available && source === 'book')] : []),
  ] };
}

export function panelSettingsOf(store: Store, c: PanelSettingsContext): PanelSettingsState {
  return { ...internalSettingsOf(store, c), flow: flowOf(store, c), book: bookOf(store, c), depth: { panes: [depthSection(store, 'depth'),
    ...store.state.depthCopies.map(copy => depthSection(store, depthCopyId(copy.n)))] } };
}

const effective = (section: SettingSection, field: string): SettingValue | undefined => section.controls.find(control => control.field === field)?.value;
const allowed = (section: SettingSection, field: string): boolean => section.controls.some(control => control.field === field && control.available);

export function setPanelSetting(store: Store, c: PanelSettingsContext, command: Exclude<PanelSettingCommand, 'get_panel_settings'>,
  params: { field?: unknown; value?: unknown; pane?: unknown }): PanelSettingsResult {
  const field = params.field, value = params.value;
  if (typeof field !== 'string') return fail('invalid_field');
  if (command === 'set_remaining_panel_setting' || command === 'set_tool_setting' || command === 'set_alert_setting') {
    const id = params.pane;
    if (typeof id !== 'string') return fail('invalid_section');
    const block: InternalBlock = command === 'set_remaining_panel_setting' ? 'remainingPanels' :
      command === 'set_tool_setting' ? 'tools' : 'advancedAlerts';
    const error = setInternalSetting(store, c, block, id, field, value);
    return error ? fail(error) : { panelSettings: panelSettingsOf(store, c) };
  }
  const before = panelSettingsOf(store, c);
  if (command === 'set_flow_setting') {
    if (!allowed(before.flow, field)) return fail('flow_setting_unavailable');
    const f = store.state.cvd;
    const enumFields: Readonly<Record<string, readonly string[]>> = { span: CVD_SPANS, rank: RANK_WINDOWS, heights: HEIGHT_MODES, scale: HERO_SCALES };
    const flagFields = ['auto', 'quietFlag', 'rebase', 'bursts', 'strip', 'stripSmall', 'stripBlink'];
    const valid = field in enumFields ? oneOf(enumFields[field]!, value) : flagFields.includes(field) ? typeof value === 'boolean' :
      field === 'top' ? int(value, 0, 32) && (value === 0 || value >= 3) : field === 'refreshMin' ? int(value, 1, 60) : false;
    if (!valid) return fail('invalid_flow_value');
    const next = readCvd({ ...f, [field]: value }) as CvdSettings;
    store.set({ cvd: next }); c.cvd.refreshSettingsPanel();
    if (effective(flowOf(store, c), field) !== value) return fail('flow_not_confirmed');
  } else if (command === 'set_book_setting') {
    if (!allowed(before.book, field)) return fail('book_setting_unavailable');
    const s = store.state;
    if (field === 'grouping') {
      if (!(value === 'auto' || (typeof value === 'number' && c.ladder.groupingOptions().includes(value))) || !c.ladder.chooseGrouping(value)) return fail('invalid_grouping');
    } else if (field === 'mode' && oneOf(['aggregated', 'single', 'compact'] as const, value)) store.set({ ladderMode: value });
    else if (field === 'show' && oneOf(['both', 'levels', 'cumulative'] as const, value)) store.set({ ladderShow: value });
    else if (field === 'curves' && oneOf(LADDER_CURVES, value)) store.set({ ladderCurves: value });
    else if (field === 'pullStack' && (value === 0 || oneOf([15, 60, 300] as const, value))) store.set({ pullStack: readPullWindow(value) });
    else if (field === 'mirror' && typeof value === 'boolean') store.set({ show: { ...s.show, mirror: value } });
    else if (field === 'cueLook' && oneOf(CUE_LOOKS, value)) store.set({ ladderCues: readLadderCues({ ...s.ladderCues, look: value }) });
    else if (field === 'cueSense' && oneOf(SENSES, value)) store.set({ ladderCues: readLadderCues({ ...s.ladderCues, sense: value }) });
    else if (field === 'cueContact' && typeof value === 'boolean') store.set({ ladderCues: readLadderCues({ ...s.ladderCues, contact: value }) });
    else if (field === 'cueHeat' && oneOf(HEAT_KINDS, value)) store.set({ ladderCues: readLadderCues({ ...s.ladderCues, heat: value }) });
    else return fail('invalid_book_value');
    if (field.startsWith('cue')) c.ladder.refreshCuesPanel();
    if (effective(bookOf(store, c), field) !== value) return fail('book_not_confirmed');
  } else {
    const pane = params.pane;
    if (typeof pane !== 'string' || !(pane === 'depth' || store.state.depthCopies.some(copy => depthCopyId(copy.n) === pane))) return fail('invalid_depth_pane');
    const section = before.depth.panes.find(item => item.id === pane);
    if (!section || !allowed(section, field)) return fail('depth_setting_unavailable');
    const setup = depthSetupOf(store, pane as DepthPaneId), source = setup.source(), current = setup.bands(source);
    if (field === 'source') {
      if (value !== 'book' && value !== 'liq') return fail('invalid_depth_source');
      if (value === 'liq' && !liqLevelsUrl()) return fail('service_unavailable');
      setup.setSource(value);
    } else if (field === 'sound') {
      if (pane !== 'depth' || source !== 'book' || typeof value !== 'boolean') return fail('invalid_depth_sound');
      setPanelSwitch(store, 'depthPane', value);
    } else {
      let patch: Partial<DepthSettings>;
      if (field === 'preset' && typeof value === 'string' && (presetMenu(source, current.preset) as readonly string[]).includes(value)) patch = { preset: value as DepthSettings['preset'], focus: null };
      else if (field === 'scale' && (value === 'linear' || value === 'detail')) patch = { scale: value };
      else if (field === 'table' && typeof value === 'boolean') patch = { table: value };
      else if (field === 'lens' && typeof value === 'boolean') patch = { lens: value };
      else if (field === 'lensKind' && oneOf(LENS_KINDS, value)) patch = { lensKind: value };
      else if (field === 'lensStrength' && typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= LENS_MAX && Math.abs(value * 20 - Math.round(value * 20)) < 1e-8) patch = { lensStrength: value };
      else return fail('invalid_depth_value');
      setup.setBands(source, readDepthSettings({ ...current, ...patch }, source, current));
    }
    const afterPane = panelSettingsOf(store, c).depth.panes.find(item => item.id === pane);
    if (!afterPane || effective(afterPane, field) !== value) return fail('depth_not_confirmed');
  }
  return { panelSettings: panelSettingsOf(store, c) };
}
