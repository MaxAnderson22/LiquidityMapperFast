import { currentCoin, loadCatalogue, switchCoin } from '../../coin.ts';
import { readColor } from '../../anchors/anchors.ts';
import { withCandleColor, CANDLE_DIRECTIONS, CANDLE_PARTS } from '../../candle-colours.ts';
import { chartChoiceOf, chartChoicePatch, readChartChoice } from '../../chart-type.ts';
import { loadCustomThemes, registerCustomThemes } from '../../custom-themes.ts';
import { isCoarse, isPhone } from '../../device.ts';
import { TIMEFRAMES } from '../../hub.ts';
import { heatmapSourceOf } from '../../scope.ts';
import { HEAT_LIT } from '../../heatmap/scales.ts';
import { CONTRAST } from '../../heatmap/window.ts';
import { LANGUAGES, language, saveLanguage, savedLanguage, t } from '../../i18n.ts';
import { liqLevelsUrl } from '../../liq-url.ts';
import { togglePatch, type Feature } from '../../shortcuts.ts';
import { pressPositions } from '../../positions/switch.ts';
import { autoTheme, prefersDark, themeChange } from '../../store.ts';
import { PALETTES, THEME_ORDER } from '../../theme.ts';
import type { Positions } from '../../positions/positions.ts';
import type { Store } from '../../store.ts';
import { extendedOf, isExtendedCommand, navigationOf, layoutOf, drawingsOf, type ExtendedContext } from './extended.ts';
import { isPanelSettingCommand, panelSettingsOf, setPanelSetting, type PanelSettingsContext, type PanelSettingsState } from './panel-settings.ts';
import { isScriptCommand, ScriptsBridge } from './scripts.ts';
import { isNotifyCommand, NotifyBridge } from './notify.ts';
import type { ScriptPane } from '../../panes/script-pane.ts';
import type { Notify } from '../../notify/notify.ts';
import type { DrawController } from '../../draw/controller.ts';
import type { Toolbar } from '../../toolbar.ts';
import type { Sounds } from '../../sound/sounds.ts';
import type { Alerts } from '../../sound/alerts.ts';
import type { AlertKind } from '../../sound/rules.ts';
import {
  LIQUICHART_BRIDGE_ORIGIN,
  LIQUICHART_BRIDGE_VERSION,
  LIQUICHART_TIMEFRAMES,
  type LiquiChartBridgeEvent,
  type LiquiChartBridgeAsset,
  type LiquiChartBridgeMarket,
  type LiquiChartBridgeHeatmap,
  type LiquiChartBridgePanel,
  type LiquiChartPanelId,
  type LiquiChartBridgeChartTool,
  type LiquiChartChartToolId,
  type LiquiChartBridgeAlert,
  type LiquiChartAlertId,
  type LiquiChartBridgeVisualSettings,
  type LiquiChartBridgeRequest,
  type LiquiChartBridgeResponse,
  type LiquiChartBridgeState,
  type LiquiChartTimeframe,
} from './protocol.ts';

const PROTOCOL = 'liquichart.bridge' as const;
const HOST_KEY = '__liquichartBridgeHost';
const BRIDGE_KEY = '__liquichartBridge';

interface LiquiChartBridgeHost {
  announce(): void;
  emit(event: LiquiChartBridgeEvent): void;
}

interface LiquiChartBridgePublic {
  dispatch(request: unknown): Promise<LiquiChartBridgeResponse>;
  attachPositions(positions: Positions | null): void;
  refreshTools(): void;
  attachExtended(context: ExtendedContext): void;
  refreshNavigation(): void;
  refreshLayout(): void;
  refreshDrawings(): void;
  attachPanelSettings(context: PanelSettingsContext): void;
  refreshPanelSettings(): void;
  attachSoundTests(sounds: Sounds, alerts: Alerts): void;
  attachScripts(pane: ScriptPane): void;
  refreshScripts(): void;
  attachNotify(notify: Notify, draw: DrawController, toolbar: Toolbar): void;
  refreshNotify(): void;
}

declare global {
  interface Window {
    __liquichartBridge?: LiquiChartBridgePublic;
    __liquichartBridgeHost?: LiquiChartBridgeHost;
  }
}

const isTimeframe = (value: unknown): value is LiquiChartTimeframe =>
  typeof value === 'string' && (LIQUICHART_TIMEFRAMES as readonly string[]).includes(value);

const stateOf = (store: Store): LiquiChartBridgeState => {
  const timeframe = store.state.timeframe;
  if (!isTimeframe(timeframe) || TIMEFRAMES[timeframe] === undefined) throw new Error('invalid timeframe in Mapper state');
  return {
    coin: currentCoin().coin,
    market: store.state.marketId,
    timeframe,
    selectionConfirmed: true,
    data: {
      status: store.state.candlesTimeframe === timeframe && store.state.candles.length > 0 ? 'ready' : 'loading',
      market: store.state.marketId,
      timeframe,
      candles: store.state.candles.length,
    },
  };
};

const assetsOf = async (): Promise<LiquiChartBridgeAsset[]> => (await loadCatalogue()).coins.map(coin => ({ coin: coin.coin, volumeUsd: coin.volumeUsd, price: coin.price }));
const marketsOf = (store: Store): LiquiChartBridgeMarket[] => store.state.markets.flatMap(m => {
  const id = m.instrumentId ?? m.id ?? '';
  return id ? [{ id, venue: m.venue ?? '', symbol: m.symbol ?? id, marketType: m.marketType ?? '', base: m.base ?? '', quote: m.quote ?? '' }] : [];
});
const heatmapOf = (store: Store): LiquiChartBridgeHeatmap => ({
  source: heatmapSourceOf(store.state),
  sources: ['aggregated', ...new Set((store.state.levels?.books ?? []).map(book => book.id))],
  style: store.state.heat.style,
  contrast: store.state.heat.contrast,
  scale: store.state.heat.scale,
  lit: store.state.heat.lit,
  auto: store.state.heat.auto,
  smooth: store.state.heat.smooth,
});
// The twelve switches in toolbar.ts PANE_TOGGLES; no other Store key is addressable through this API.
const PANELS: readonly (readonly [LiquiChartPanelId, string])[] = [
  ['cvd', t('Flow')], ['book', t('Book')], ['profile', t('Profile')], ['depth', t('Depth')],
  ['oi', 'OI'], ['sizes', t('Flow history')], ['ls', t('L/S')], ['stats', t('Stats')],
  ['volume', t('Volume')], ['delta', t('Delta')], ['lt', 'LT'], ['funding', t('Funding')],
];
const isPanel = (value: unknown): value is LiquiChartPanelId =>
  typeof value === 'string' && PANELS.some(([id]) => id === value);
const panelsOf = (store: Store): LiquiChartBridgePanel[] =>
  PANELS.map(([id, label]) => ({ id, label, active: store.state.show[id] }));
const panelOf = (store: Store, id: LiquiChartPanelId): LiquiChartBridgePanel => {
  const label = PANELS.find(([key]) => key === id)![1];
  return { id, label, active: store.state.show[id] };
};
// The on/off controls in toolbar.ts Chart, excluding Range's one-shot selection.
const CHART_TOOLS: readonly (readonly [LiquiChartChartToolId, string])[] = [
  ['footprint', t('Footprint')], ['trades', t('Trades')], ['liquidations', t('Liquidations')],
  ['liqLevels', t('Liquidation levels')], ['positions', t('+PnL positions')], ['absorption', t('Absorption')],
  ['traded', t('Volume profile')], ['tpo', t('TPO')], ['keyLevels', t('Key levels')],
  ['vwap', t('VWAP')], ['scripts', t('Scripts')],
];
const isChartTool = (value: unknown): value is LiquiChartChartToolId =>
  typeof value === 'string' && CHART_TOOLS.some(([id]) => id === value);
const chartToolOf = (store: Store, positions: Positions | null, id: LiquiChartChartToolId): LiquiChartBridgeChartTool => {
  const label = CHART_TOOLS.find(([key]) => key === id)![1];
  const s = store.state;
  if (id === 'liqLevels' && !liqLevelsUrl()) return { id, label, available: false, active: false, reason: 'service_unavailable' };
  if (id === 'positions') {
    if (!positions || positions.switchState === 'hidden') return { id, label, available: false, active: false, reason: 'not_offered' };
    if (positions.switchState === 'locked') return { id, label, available: false, active: false, reason: 'plus_required' };
    if (pressPositions(positions.switchState, positions.absent === 'other-coin') !== 'switch')
      return { id, label, available: false, active: false, reason: 'btc_only' };
    return { id, label, available: true, active: positions.switchState === 'on' && positions.shown };
  }
  const active = id === 'footprint' ? s.show.footprint : id === 'trades' ? s.show.bubbles :
    id === 'liquidations' ? s.liquidations.on : id === 'liqLevels' ? s.liqLevels.on :
    id === 'absorption' ? s.absorption.on : id === 'traded' ? s.show.traded :
    id === 'tpo' ? s.tpo.on : id === 'keyLevels' ? s.keyLevels.on :
    id === 'vwap' ? s.vwap.on : s.show.script;
  return { id, label, available: true, active };
};
const chartToolsOf = (store: Store, positions: Positions | null): LiquiChartBridgeChartTool[] =>
  CHART_TOOLS.map(([id]) => chartToolOf(store, positions, id));
const ALERTS: readonly (readonly [LiquiChartAlertId, string])[] = [
  ['highlights', t('Highlights')], ['sounds', t('Sounds')], ['waves', t('Waves')],
];
const isAlert = (value: unknown): value is LiquiChartAlertId =>
  typeof value === 'string' && ALERTS.some(([id]) => id === value);
const alertOf = (store: Store, id: LiquiChartAlertId): LiquiChartBridgeAlert => ({
  id, label: ALERTS.find(([key]) => key === id)![1], available: true,
  active: id === 'highlights' ? store.state.highlight.on : id === 'sounds' ? store.state.sounds.on : store.state.material === 'glass',
  ...(id === 'sounds' ? { status: !store.state.sounds.on ? 'off' as const : store.state.soundState === 'running' ? 'running' as const : 'locked' as const } : {}),
});
const alertsOf = (store: Store): LiquiChartBridgeAlert[] => ALERTS.map(([id]) => alertOf(store, id));
const visualOf = (store: Store): LiquiChartBridgeVisualSettings => {
  const s = store.state;
  return {
    scope: s.scope, chartType: chartChoiceOf(s.chartType, s.show.candles), candleColors: s.candleColors,
    extremeTags: s.extremeTags, themeChoice: s.themePicked ? s.theme : 'auto', theme: s.theme,
    themes: [{ id: 'auto', label: t('Automatic') }, ...THEME_ORDER.map(id => ({ id, label: PALETTES[id]!.label })),
      ...loadCustomThemes().map(theme => ({ id: theme.id, label: theme.name }))],
    languageChoice: savedLanguage(), effectiveLanguage: language(),
    languages: [{ id: 'auto', label: t('Automatic') }, ...LANGUAGES.map(item => ({ id: item.code, label: item.name }))],
    timeZone: s.timeZone, units: s.units,
  };
};

const response = (request: LiquiChartBridgeRequest, origin: string, state?: LiquiChartBridgeState, error?: { code: string; message: string }, extra: { assets?: LiquiChartBridgeAsset[]; markets?: LiquiChartBridgeMarket[]; heatmap?: LiquiChartBridgeHeatmap; panels?: LiquiChartBridgePanel[]; panel?: LiquiChartBridgePanel; chartTools?: LiquiChartBridgeChartTool[]; chartTool?: LiquiChartBridgeChartTool; alerts?: LiquiChartBridgeAlert[]; alert?: LiquiChartBridgeAlert; waveStrength?: number; visual?: LiquiChartBridgeVisualSettings; navigation?: Record<string, unknown>; layout?: Record<string, unknown>; drawings?: Record<string, unknown>; panelSettings?: PanelSettingsState; soundTest?: { kind: string; id: string; side: string; accepted: true }; scripts?: Record<string, unknown>; scriptResult?: Record<string, unknown>; scriptFile?: string; reload?: boolean; selectionConfirmed?: boolean } = {}): LiquiChartBridgeResponse => ({
  protocol: PROTOCOL, version: LIQUICHART_BRIDGE_VERSION, origin, id: request.id, ok: !error, ...(state ? { state } : {}), ...(error ? { error } : {}), ...extra,
});

const invalid = (request: Partial<LiquiChartBridgeRequest>, origin: string, code: string, message: string): LiquiChartBridgeResponse => ({
  protocol: PROTOCOL, version: LIQUICHART_BRIDGE_VERSION, origin, id: typeof request.id === 'string' ? request.id : '', ok: false, error: { code, message },
});

function validRequest(value: unknown, origin: string): value is LiquiChartBridgeRequest {
  if (!value || typeof value !== 'object') return false;
  const request = value as Partial<LiquiChartBridgeRequest>;
  return request.protocol === PROTOCOL && request.version === LIQUICHART_BRIDGE_VERSION && request.origin === origin &&
    typeof request.id === 'string' && request.id.length > 0 && request.id.length <= 128 &&
    (request.command === 'get_state' || request.command === 'get_assets' || request.command === 'get_markets' ||
      request.command === 'set_coin' || request.command === 'set_market' || request.command === 'set_timeframe' ||
      request.command === 'get_heatmap' || request.command === 'set_heatmap_source' || request.command === 'set_heatmap_style' ||
      request.command === 'set_heatmap_contrast' || request.command === 'set_heatmap_scale' || request.command === 'set_heatmap_lit' ||
      request.command === 'set_heatmap_auto' || request.command === 'set_heatmap_smooth' ||
      request.command === 'get_panels' || request.command === 'get_panel_state' || request.command === 'set_panel' ||
      request.command === 'get_chart_tools' || request.command === 'get_chart_tool_state' || request.command === 'set_chart_tool' ||
      request.command === 'get_alerts' || request.command === 'get_alert_state' || request.command === 'set_alert' || request.command === 'set_wave_strength' ||
      request.command === 'get_visual_settings' || request.command === 'set_scope' || request.command === 'set_chart_type' ||
      request.command === 'set_candle_color' || request.command === 'set_extreme_tags' || request.command === 'set_theme' ||
      request.command === 'set_language' || request.command === 'set_time_zone' || request.command === 'set_units' ||
      request.command === 'test_alert_sound' || isExtendedCommand(request.command) || isPanelSettingCommand(request.command) || isScriptCommand(request.command) || isNotifyCommand(request.command));
}

export function installLiquiChartBridge(store: Store): LiquiChartBridgePublic {
  const origin = window.location.origin;
  let positions: Positions | null = null;
  let extended: ExtendedContext | null = null;
  let panelContext: PanelSettingsContext | null = null;
  let soundTests: { sounds: Sounds; alerts: Alerts } | null = null;
  let scripts: ScriptsBridge | null = null;
  let notify: NotifyBridge | null = null;
  const emitNotify = (): void => {
    if (!notify) return;
    window[HOST_KEY]?.emit({ protocol: PROTOCOL, version: LIQUICHART_BRIDGE_VERSION, origin,
      event: 'notify_changed', notify: notify.state() });
  };
  const emitScripts = (): void => {
    if (!scripts) return;
    window[HOST_KEY]?.emit({ protocol: PROTOCOL, version: LIQUICHART_BRIDGE_VERSION, origin,
      event: 'scripts_changed', scripts: scripts.state() });
  };
  const emitPanelSettings = (): void => {
    if (!panelContext) return;
    window[HOST_KEY]?.emit({ protocol: PROTOCOL, version: LIQUICHART_BRIDGE_VERSION, origin,
      event: 'panel_settings_changed', panelSettings: panelSettingsOf(store, panelContext) });
  };
  const emitExtended = (event: 'navigation_changed' | 'layout_changed' | 'drawings_changed'): void => {
    if (!extended) return;
    window[HOST_KEY]?.emit({ protocol: PROTOCOL, version: LIQUICHART_BRIDGE_VERSION, origin, event,
      ...(event === 'navigation_changed' ? { navigation: navigationOf(store, extended) } : {}),
      ...(event === 'layout_changed' ? { layout: layoutOf(store, extended) } : {}),
      ...(event === 'drawings_changed' ? { drawings: drawingsOf(store, extended) } : {}) });
  };
  const dispatch = async (value: unknown): Promise<LiquiChartBridgeResponse> => {
    const candidate = (value && typeof value === 'object' ? value : {}) as Partial<LiquiChartBridgeRequest>;
    if (origin !== LIQUICHART_BRIDGE_ORIGIN) return invalid(candidate, origin, 'invalid_origin', 'The Mapper bridge only accepts its local origin.');
    if (!validRequest(value, origin)) return invalid(candidate, origin, 'invalid_request', 'Invalid bridge request or origin.');
    const request = value as LiquiChartBridgeRequest;
    try {
      if (request.command === 'get_state') return response(request, origin, stateOf(store), undefined, { assets: await assetsOf(), markets: marketsOf(store), heatmap: heatmapOf(store), panels: panelsOf(store), chartTools: chartToolsOf(store, positions), alerts: alertsOf(store), waveStrength: store.state.waveStrength, visual: visualOf(store), ...(extended ? { navigation: navigationOf(store, extended), layout: layoutOf(store, extended), drawings: drawingsOf(store, extended) } : {}), ...(panelContext ? { panelSettings: panelSettingsOf(store, panelContext) } : {}), ...(scripts ? { scripts: scripts.state() } : {}), ...(notify ? { notify: notify.state() } : {}), selectionConfirmed: true });
      if (isNotifyCommand(request.command)) {
        if (!notify) return response(request, origin, undefined, { code: 'unavailable', message: 'Notify is not ready.' });
        const result = await notify.run(request.command, request.params ?? {});
        return response(request, origin, undefined, result.error as { code: string; message: string } | undefined, result);
      }
      if (isScriptCommand(request.command)) {
        if (!scripts) return response(request, origin, undefined, { code: 'unavailable', message: 'Scripts are not ready.' });
        const result = await scripts.run(request.command, request.params ?? {});
        return response(request, origin, undefined, result.error, result);
      }
      if (isPanelSettingCommand(request.command)) {
        if (!panelContext) return response(request, origin, undefined, { code: 'unavailable', message: 'Mapper panels are not ready.' });
        const result = request.command === 'get_panel_settings' ? { panelSettings: panelSettingsOf(store, panelContext) } :
          setPanelSetting(store, panelContext, request.command, request.params ?? {});
        if (!result.error) emitPanelSettings();
        return response(request, origin, undefined, result.error, result);
      }
      if (request.command === 'test_alert_sound') {
        if (!soundTests) return response(request, origin, undefined, { code: 'unavailable', message: 'Sound engine is not ready.' });
        if (store.state.soundState !== 'running') return response(request, origin, undefined,
          { code: 'sound_locked', message: 'Click the Mapper page to unlock audio before testing sounds.' });
        const kind = request.params?.pane, id = request.params?.id, side = request.params?.side;
        if (kind === 'trade' && typeof id === 'string' && store.state.sounds.tiers.some(t => t.id === id) && (side === 'buy' || side === 'sell'))
          soundTests.sounds.test(id, side);
        else if (kind === 'liquidation' && typeof id === 'string' && store.state.sounds.liquidations.tiers.some(t => t.id === id) && (side === 'long' || side === 'short'))
          soundTests.sounds.testLiquidation(id, side);
        else if (kind === 'panel' && typeof id === 'string' && (['flow-burst', 'bar-delta', 'wall-appeared', 'wall-pulled', 'imbalance', 'depth-extreme', 'oi-jump'] as readonly string[]).includes(id) && (side === 'buy' || side === 'sell' || side === 'none'))
          soundTests.alerts.test(id as AlertKind, side === 'none' ? null : side);
        else return response(request, origin, undefined, { code: 'invalid_sound_test', message: 'Unknown sound test.' });
        return response(request, origin, undefined, undefined, { soundTest: { kind, id: id as string, side: side as string, accepted: true } });
      }
      if (isExtendedCommand(request.command)) {
        if (!extended) return response(request, origin, undefined, { code: 'unavailable', message: 'Mapper controls are not ready.' });
        const result = extendedOf(store, extended, request.command, request.params ?? {});
        if (!result.error) {
          if (result.navigation) emitExtended('navigation_changed');
          if (result.layout) emitExtended('layout_changed');
          if (result.drawings) emitExtended('drawings_changed');
        }
        return response(request, origin, undefined, result.error, result);
      }
      if (request.command === 'get_assets') return response(request, origin, undefined, undefined, { assets: await assetsOf() });
      if (request.command === 'get_markets') return response(request, origin, undefined, undefined, { markets: marketsOf(store) });
      if (request.command === 'get_heatmap') return response(request, origin, undefined, undefined, { heatmap: heatmapOf(store) });
      if (request.command === 'get_panels') return response(request, origin, undefined, undefined, { panels: panelsOf(store) });
      if (request.command === 'get_chart_tools') return response(request, origin, undefined, undefined, { chartTools: chartToolsOf(store, positions) });
      if (request.command === 'get_alerts') return response(request, origin, undefined, undefined, { alerts: alertsOf(store), waveStrength: store.state.waveStrength });
      if (request.command === 'get_visual_settings') return response(request, origin, undefined, undefined, { visual: visualOf(store) });
      if (request.command === 'set_scope') {
        const scope = request.params?.scope;
        if (scope !== 'all' && scope !== 'spot' && scope !== 'perp') return response(request, origin, undefined, { code: 'invalid_scope', message: 'unknown scope' }, { visual: visualOf(store) });
        store.set({ scope });
        return response(request, origin, undefined, store.state.scope === scope ? undefined : { code: 'scope_not_confirmed', message: 'scope was not confirmed' }, { visual: visualOf(store) });
      }
      if (request.command === 'set_chart_type') {
        const choice = typeof request.params?.chartType === 'string' ? readChartChoice(request.params.chartType) : null;
        if (!choice) return response(request, origin, undefined, { code: 'invalid_chart_type', message: 'unknown chart type' }, { visual: visualOf(store) });
        store.set(chartChoicePatch(choice, store.state.show));
        const effective = chartChoiceOf(store.state.chartType, store.state.show.candles);
        return response(request, origin, undefined, effective === choice ? undefined : { code: 'chart_type_not_confirmed', message: 'chart type was not confirmed' }, { visual: visualOf(store) });
      }
      if (request.command === 'set_candle_color') {
        const direction = request.params?.direction, part = request.params?.part, color = request.params?.color;
        if (!CANDLE_DIRECTIONS.includes(direction as 'up' | 'down') || !CANDLE_PARTS.includes(part as 'body' | 'border' | 'wick') ||
          (color !== null && !readColor(color)))
          return response(request, origin, undefined, { code: 'invalid_candle_color', message: 'use a direction, part and #rrggbb color or null' }, { visual: visualOf(store) });
        const side = direction as 'up' | 'down', piece = part as 'body' | 'border' | 'wick';
        const wanted = color === null ? undefined : readColor(color)!;
        store.set({ candleColors: withCandleColor(store.state.candleColors, side, piece, color as string | null) });
        const effective = store.state.candleColors[side][piece];
        return response(request, origin, undefined, effective === wanted ? undefined : { code: 'candle_color_not_confirmed', message: 'candle color was not confirmed' }, { visual: visualOf(store) });
      }
      if (request.command === 'set_extreme_tags') {
        const value = request.params?.extremeTags;
        if (typeof value !== 'boolean') return response(request, origin, undefined, { code: 'invalid_extreme_tags', message: 'extremeTags must be boolean' }, { visual: visualOf(store) });
        store.set({ extremeTags: value });
        return response(request, origin, undefined, store.state.extremeTags === value ? undefined : { code: 'extreme_tags_not_confirmed', message: 'extreme tags were not confirmed' }, { visual: visualOf(store) });
      }
      if (request.command === 'set_theme') {
        const choice = request.params?.theme;
        if (typeof choice !== 'string') return response(request, origin, undefined, { code: 'invalid_theme', message: 'unknown theme' }, { visual: visualOf(store) });
        const custom = loadCustomThemes();
        const allowed = choice === 'auto' || THEME_ORDER.some(id => id === choice) || custom.some(theme => theme.id === choice);
        if (!allowed) return response(request, origin, undefined, { code: 'unavailable_theme', message: 'theme is not available' }, { visual: visualOf(store) });
        registerCustomThemes(custom);
        const id = choice === 'auto' ? autoTheme(isPhone() && isCoarse(), prefersDark()) : choice;
        store.set(themeChange(store.state, id, choice !== 'auto'));
        const effective = visualOf(store);
        return response(request, origin, undefined, effective.themeChoice === choice && effective.theme === id ? undefined : { code: 'theme_not_confirmed', message: 'theme was not confirmed' }, { visual: effective });
      }
      if (request.command === 'set_language') {
        const choice = request.params?.language;
        if (typeof choice !== 'string' || (choice !== 'auto' && !LANGUAGES.some(item => item.code === choice)))
          return response(request, origin, undefined, { code: 'invalid_language', message: 'language is not available' }, { visual: visualOf(store) });
        const previous = savedLanguage();
        if (choice !== previous) saveLanguage(choice);
        if (savedLanguage() !== choice) return response(request, origin, undefined, { code: 'language_not_saved', message: 'browser storage did not keep the language' }, { visual: visualOf(store) });
        const url = new URL(window.location.href), overridden = url.searchParams.has('lang');
        if (overridden) url.searchParams.delete('lang');
        if (choice !== previous || overridden) {
          setTimeout(() => { if (overridden) window.location.replace(url); else window.location.reload(); }, 0);
          return response(request, origin, undefined, undefined, { visual: visualOf(store), reload: true, selectionConfirmed: false });
        }
        return response(request, origin, undefined, undefined, { visual: visualOf(store) });
      }
      if (request.command === 'set_time_zone') {
        const timeZone = request.params?.timeZone;
        if (timeZone !== 'local' && timeZone !== 'utc') return response(request, origin, undefined, { code: 'invalid_time_zone', message: 'unknown time zone' }, { visual: visualOf(store) });
        store.set({ timeZone });
        return response(request, origin, undefined, store.state.timeZone === timeZone ? undefined : { code: 'time_zone_not_confirmed', message: 'time zone was not confirmed' }, { visual: visualOf(store) });
      }
      if (request.command === 'set_units') {
        const units = request.params?.units;
        if (units !== 'usd' && units !== 'coin') return response(request, origin, undefined, { code: 'invalid_units', message: 'unknown units' }, { visual: visualOf(store) });
        store.set({ units });
        return response(request, origin, undefined, store.state.units === units ? undefined : { code: 'units_not_confirmed', message: 'units were not confirmed' }, { visual: visualOf(store) });
      }
      if (request.command === 'get_alert_state' || request.command === 'set_alert') {
        const id = request.params?.alert;
        if (!isAlert(id)) return response(request, origin, undefined, { code: 'invalid_alert', message: 'unknown alert' }, { alerts: alertsOf(store) });
        const before = alertOf(store, id);
        if (request.command === 'get_alert_state') return response(request, origin, undefined, undefined, { alert: before });
        const active = request.params?.active;
        if (typeof active !== 'boolean') return response(request, origin, undefined, { code: 'invalid_alert_state', message: 'active must be boolean' }, { alert: before });
        if (before.active !== active) {
          if (id === 'highlights') store.set(togglePatch(store.state, 'highlights'));
          else if (id === 'sounds') store.set({ sounds: { ...store.state.sounds, on: active } });
          else store.set({ material: active ? 'glass' : 'solid' });
        }
        const effective = alertOf(store, id);
        if (effective.active !== active) return response(request, origin, undefined, { code: 'alert_not_confirmed', message: 'alert state was not confirmed' }, { alert: effective, alerts: alertsOf(store) });
        return response(request, origin, undefined, undefined, { alert: effective, alerts: alertsOf(store), waveStrength: store.state.waveStrength });
      }
      if (request.command === 'set_wave_strength') {
        const strength = request.params?.strength;
        if (typeof strength !== 'number' || !Number.isInteger(strength) || strength < 0 || strength > 100 || strength % 5 !== 0)
          return response(request, origin, undefined, { code: 'invalid_wave_strength', message: 'strength must be 0..100 in steps of 5' }, { waveStrength: store.state.waveStrength });
        store.set({ waveStrength: strength });
        return response(request, origin, undefined, store.state.waveStrength === strength ? undefined : { code: 'wave_strength_not_confirmed', message: 'wave strength was not confirmed' }, { waveStrength: store.state.waveStrength, alerts: alertsOf(store) });
      }
      if (request.command === 'get_chart_tool_state' || request.command === 'set_chart_tool') {
        const id = request.params?.tool;
        if (!isChartTool(id)) return response(request, origin, undefined, { code: 'invalid_chart_tool', message: 'unknown chart tool' }, { chartTools: chartToolsOf(store, positions) });
        const before = chartToolOf(store, positions, id);
        if (request.command === 'get_chart_tool_state') return response(request, origin, undefined, undefined, { chartTool: before });
        const active = request.params?.active;
        if (typeof active !== 'boolean') return response(request, origin, undefined, { code: 'invalid_chart_tool_state', message: 'active must be boolean' }, { chartTool: before });
        if (!before.available) return response(request, origin, undefined, { code: 'chart_tool_unavailable', message: before.reason ?? 'unavailable' }, { chartTool: before });
        if (before.active !== active) {
          if (id === 'positions') positions!.prefs.set({ on: active });
          else if (id === 'scripts') store.set({ show: { ...store.state.show, script: active } });
          else store.set(togglePatch(store.state, id as Feature));
        }
        const effective = chartToolOf(store, positions, id);
        if (effective.active !== active || !effective.available)
          return response(request, origin, undefined, { code: 'chart_tool_not_confirmed', message: 'chart tool state was not confirmed' }, { chartTool: effective, chartTools: chartToolsOf(store, positions) });
        return response(request, origin, undefined, undefined, { chartTool: effective, chartTools: chartToolsOf(store, positions) });
      }
      if (request.command === 'get_panel_state' || request.command === 'set_panel') {
        const id = request.params?.panel;
        if (!isPanel(id)) return response(request, origin, undefined, { code: 'invalid_panel', message: 'unknown panel' }, { panels: panelsOf(store) });
        if (request.command === 'get_panel_state') return response(request, origin, undefined, undefined, { panel: panelOf(store, id) });
        const active = request.params?.active;
        if (typeof active !== 'boolean') return response(request, origin, undefined, { code: 'invalid_panel_state', message: 'active must be boolean' }, { panel: panelOf(store, id) });
        if (store.state.show[id] !== active || (id === 'depth' && active && !store.state.depthFirst)) {
          // Match the original toolbar switch, including Depth's restoration of its first pane.
          store.set({ show: { ...store.state.show, [id]: active }, ...(id === 'depth' && active ? { depthFirst: true } : {}) });
        }
        const effective = panelOf(store, id);
        if (effective.active !== active) return response(request, origin, undefined, { code: 'panel_not_confirmed', message: 'panel state was not confirmed' }, { panel: effective, panels: panelsOf(store) });
        return response(request, origin, undefined, undefined, { panel: effective, panels: panelsOf(store) });
      }
      if (request.command.startsWith('set_heatmap_')) {
        const field = request.command.slice('set_heatmap_'.length);
        const value = request.params?.[field as keyof NonNullable<LiquiChartBridgeRequest['params']>];
        const h = store.state.heat;
        const valid = field === 'source' ? typeof value === 'string' && heatmapOf(store).sources.includes(value) :
          field === 'style' ? value === 'size' || value === 'sides' :
          field === 'contrast' ? typeof value === 'number' && Number.isInteger(value) && value >= CONTRAST.min && value <= CONTRAST.max :
          field === 'scale' ? value === 'classic' || value === 'apart' || value === 'walls' :
          field === 'lit' ? typeof value === 'number' && Number.isFinite(value) && value >= HEAT_LIT.min && value <= HEAT_LIT.max && Math.abs(value * 10 - Math.round(value * 10)) < 1e-8 :
          field === 'auto' ? typeof value === 'boolean' :
          field === 'smooth' ? value === 'auto' || value === 'off' : false;
        if (!valid) return response(request, origin, undefined, { code: 'invalid_heatmap_value', message: `invalid ${field} value` }, { heatmap: heatmapOf(store) });
        if (field === 'source') store.set({ heatmapSource: value as string });
        else if (field === 'style') store.set({ heat: { ...h, style: value as 'size' | 'sides' } });
        else if (field === 'contrast') store.set({ heat: { ...h, contrast: value as number } });
        else if (field === 'scale') store.set({ heat: { ...h, scale: value as 'classic' | 'apart' | 'walls' } });
        else if (field === 'lit') store.set({ heat: { ...h, lit: value as number } });
        else if (field === 'auto') store.set({ heat: { ...h, auto: value as boolean } });
        else if (field === 'smooth') store.set({ heat: { ...h, smooth: value as 'auto' | 'off' } });
        const effective = heatmapOf(store);
        if (effective[field as keyof LiquiChartBridgeHeatmap] !== value)
          return response(request, origin, undefined, { code: 'heatmap_not_confirmed', message: `${field} was not confirmed` }, { heatmap: effective });
        return response(request, origin, undefined, undefined, { heatmap: effective });
      }
      if (request.command === 'set_coin') {
        const coin = typeof request.params?.coin === 'string' ? request.params.coin.trim().toUpperCase() : '';
        const assets = await assetsOf();
        if (!assets.some(asset => asset.coin === coin)) return response(request, origin, undefined, { code: 'unavailable_coin', message: `coin is not available: ${coin || '(empty)'}` }, { assets });
        if (coin === currentCoin().coin) return response(request, origin, stateOf(store), undefined, { assets, markets: marketsOf(store), selectionConfirmed: true });
        setTimeout(() => switchCoin(coin), 0);
        return response(request, origin, undefined, undefined, { assets, reload: true, selectionConfirmed: false });
      }
      if (request.command === 'set_market') {
        const market = typeof request.params?.market === 'string' ? request.params.market : '';
        if (!marketsOf(store).some(item => item.id === market)) return response(request, origin, undefined, { code: 'unavailable_market', message: `market is not available: ${market || '(empty)'}` }, { markets: marketsOf(store) });
        store.set({ marketId: market });
        return response(request, origin, stateOf(store), undefined, { markets: marketsOf(store), selectionConfirmed: true });
      }
      const timeframe = request.params?.timeframe;
      if (!isTimeframe(timeframe)) return response(request, origin, undefined, { code: 'invalid_timeframe', message: `timeframe must be one of ${LIQUICHART_TIMEFRAMES.join(', ')}` });
      store.set({ timeframe });
      return response(request, origin, stateOf(store), undefined, { markets: marketsOf(store), selectionConfirmed: true });
    } catch (error) {
      if (isNotifyCommand(request.command)) return response(request, origin, undefined, { code: 'notify_error', message: 'Notify operation failed.' });
      return response(request, origin, undefined, { code: 'state_error', message: error instanceof Error ? error.message : String(error) });
    }
  };
  let lastChartToolsKey = JSON.stringify(chartToolsOf(store, positions));
  let lastAlertsKey = JSON.stringify([alertsOf(store), store.state.waveStrength]);
  let lastVisualKey = JSON.stringify(visualOf(store));
  const refreshTools = (): void => {
    const chartTools = chartToolsOf(store, positions);
    const key = JSON.stringify(chartTools);
    if (key !== lastChartToolsKey) {
      lastChartToolsKey = key;
      window[HOST_KEY]?.emit({ protocol: PROTOCOL, version: LIQUICHART_BRIDGE_VERSION, origin, event: 'chart_tools_changed', chartTools });
    }
  };
  const bridge: LiquiChartBridgePublic = {
    dispatch,
    attachPositions(next) { positions = next; next?.prefs.subscribe(() => { refreshTools(); emitPanelSettings(); }); refreshTools(); emitPanelSettings(); },
    refreshTools,
    attachExtended(context) { extended = context; emitExtended('navigation_changed'); emitExtended('layout_changed'); emitExtended('drawings_changed'); },
    refreshNavigation() { emitExtended('navigation_changed'); },
    refreshLayout() { emitExtended('layout_changed'); },
    refreshDrawings() { emitExtended('drawings_changed'); },
    attachPanelSettings(context) { panelContext = context; emitPanelSettings(); },
    refreshPanelSettings: emitPanelSettings,
    attachSoundTests(sounds, alerts) { soundTests = { sounds, alerts }; },
    attachScripts(pane) { scripts = new ScriptsBridge(store, pane, emitScripts); emitScripts(); },
    refreshScripts: emitScripts,
    attachNotify(next, draw, toolbar) { notify = new NotifyBridge(next, draw, toolbar, emitNotify); emitNotify(); },
    refreshNotify: emitNotify,
  };
  window.addEventListener('focus', emitNotify);
  window[BRIDGE_KEY] = bridge;
  const host = window[HOST_KEY];
  host?.announce();
  let lastDataKey = '';
  let lastHeatmapKey = JSON.stringify(heatmapOf(store));
  let lastPanelsKey = JSON.stringify(panelsOf(store).map(panel => panel.active));
  store.subscribe((state, changed) => {
    if (changed.has('show') || changed.has('scriptBars') || changed.has('marketId') || changed.has('timeframe')) emitScripts();
    if (changed.has('cvd') || changed.has('flowView') || changed.has('phoneFlow') || changed.has('phoneTape') || changed.has('show') ||
      changed.has('grouping') || changed.has('ladderMode') || changed.has('ladderShow') || changed.has('ladderCurves') || changed.has('pullStack') ||
      changed.has('ladderCues') || changed.has('depthBands') || changed.has('liqBands') || changed.has('depthSource') || changed.has('depthCopies') ||
      changed.has('depthFirst') || changed.has('sounds') || changed.has('highlight') || changed.has('absorption') ||
      changed.has('trades') || changed.has('liquidations') || changed.has('liqLevels') || changed.has('traded') ||
      changed.has('tpo') || changed.has('keyLevels') || changed.has('vwap') || changed.has('footprint') ||
      changed.has('delta') || changed.has('lt') || changed.has('barStatOptions') || changed.has('oiChange') ||
      changed.has('oiTable') || changed.has('sizesTable') || changed.has('sizeBars') || changed.has('lsMetric') ||
      changed.has('lsHl') || changed.has('lsHlUnit') || changed.has('lsExchanges') || changed.has('lsTable') ||
      changed.has('deltaTable') || changed.has('ltTable') || changed.has('fundingTable') || changed.has('fundingVenue') ||
      changed.has('marketId') || changed.has('markets')) emitPanelSettings();
    if (changed.has('replay')) emitExtended('navigation_changed');
    if (changed.has('show') || changed.has('flowView')) emitExtended('layout_changed');
    if (changed.has('draw') || changed.has('replay') || changed.has('range') || changed.has('rangeTool')) emitExtended('drawings_changed');
    if (changed.has('scope') || changed.has('chartType') || changed.has('show') || changed.has('candleColors') ||
      changed.has('extremeTags') || changed.has('theme') || changed.has('themePicked') || changed.has('timeZone') || changed.has('units')) {
      const visual = visualOf(store), key = JSON.stringify(visual);
      if (key !== lastVisualKey) {
        lastVisualKey = key;
        window[HOST_KEY]?.emit({ protocol: PROTOCOL, version: LIQUICHART_BRIDGE_VERSION, origin, event: 'visual_changed', visual });
      }
    }
    if (changed.has('highlight') || changed.has('sounds') || changed.has('soundState') || changed.has('material') || changed.has('waveStrength')) {
      const alerts = alertsOf(store), waveStrength = state.waveStrength;
      const key = JSON.stringify([alerts, waveStrength]);
      if (key !== lastAlertsKey) {
        lastAlertsKey = key;
        window[HOST_KEY]?.emit({ protocol: PROTOCOL, version: LIQUICHART_BRIDGE_VERSION, origin, event: 'alerts_changed', alerts, waveStrength });
      }
    }
    if (changed.has('show') || changed.has('liquidations') || changed.has('liqLevels') || changed.has('absorption') || changed.has('tpo') || changed.has('keyLevels') || changed.has('vwap')) refreshTools();
    if (changed.has('show')) {
      const panels = panelsOf(store);
      const key = JSON.stringify(panels.map(panel => panel.active));
      if (key !== lastPanelsKey) {
        lastPanelsKey = key;
        window[HOST_KEY]?.emit({ protocol: PROTOCOL, version: LIQUICHART_BRIDGE_VERSION, origin, event: 'panels_changed', panels });
      }
    }
    if (changed.has('heat') || changed.has('heatmapSource') || changed.has('levels')) {
      const heatmap = heatmapOf(store);
      const key = JSON.stringify(heatmap);
      if (key !== lastHeatmapKey) {
        lastHeatmapKey = key;
        window[HOST_KEY]?.emit({ protocol: PROTOCOL, version: LIQUICHART_BRIDGE_VERSION, origin, event: 'heatmap_changed', heatmap });
      }
    }
    const relevant = changed.has('timeframe') || changed.has('marketId') || changed.has('candles') || changed.has('candlesTimeframe') || changed.has('markets');
    if (!relevant) return;
    const nextState = stateOf(store);
    const dataKey = `${nextState.market}|${nextState.timeframe}|${nextState.data.status}`;
    if (!changed.has('markets') && dataKey === lastDataKey) return;
    lastDataKey = dataKey;
    const event: LiquiChartBridgeEvent = {
      protocol: PROTOCOL,
      version: LIQUICHART_BRIDGE_VERSION,
      origin,
      event: 'state_changed',
      state: nextState,
      ...(changed.has('markets') ? { markets: marketsOf(store) } : {}),
    };
    window[HOST_KEY]?.emit(event);
  });
  return bridge;
}
