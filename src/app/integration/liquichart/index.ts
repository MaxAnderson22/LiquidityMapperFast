import { currentCoin, loadCatalogue, switchCoin } from '../../coin.ts';
import { TIMEFRAMES } from '../../hub.ts';
import { heatmapSourceOf } from '../../scope.ts';
import { HEAT_LIT } from '../../heatmap/scales.ts';
import { CONTRAST } from '../../heatmap/window.ts';
import { t } from '../../i18n.ts';
import type { Store } from '../../store.ts';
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

const response = (request: LiquiChartBridgeRequest, origin: string, state?: LiquiChartBridgeState, error?: { code: string; message: string }, extra: { assets?: LiquiChartBridgeAsset[]; markets?: LiquiChartBridgeMarket[]; heatmap?: LiquiChartBridgeHeatmap; panels?: LiquiChartBridgePanel[]; panel?: LiquiChartBridgePanel; reload?: boolean; selectionConfirmed?: boolean } = {}): LiquiChartBridgeResponse => ({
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
      request.command === 'get_panels' || request.command === 'get_panel_state' || request.command === 'set_panel');
}

export function installLiquiChartBridge(store: Store): LiquiChartBridgePublic {
  const origin = window.location.origin;
  const dispatch = async (value: unknown): Promise<LiquiChartBridgeResponse> => {
    const candidate = (value && typeof value === 'object' ? value : {}) as Partial<LiquiChartBridgeRequest>;
    if (origin !== LIQUICHART_BRIDGE_ORIGIN) return invalid(candidate, origin, 'invalid_origin', 'The Mapper bridge only accepts its local origin.');
    if (!validRequest(value, origin)) return invalid(candidate, origin, 'invalid_request', 'Invalid bridge request or origin.');
    const request = value as LiquiChartBridgeRequest;
    try {
      if (request.command === 'get_state') return response(request, origin, stateOf(store), undefined, { assets: await assetsOf(), markets: marketsOf(store), heatmap: heatmapOf(store), panels: panelsOf(store), selectionConfirmed: true });
      if (request.command === 'get_assets') return response(request, origin, undefined, undefined, { assets: await assetsOf() });
      if (request.command === 'get_markets') return response(request, origin, undefined, undefined, { markets: marketsOf(store) });
      if (request.command === 'get_heatmap') return response(request, origin, undefined, undefined, { heatmap: heatmapOf(store) });
      if (request.command === 'get_panels') return response(request, origin, undefined, undefined, { panels: panelsOf(store) });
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
      return response(request, origin, undefined, { code: 'state_error', message: error instanceof Error ? error.message : String(error) });
    }
  };
  const bridge: LiquiChartBridgePublic = { dispatch };
  window[BRIDGE_KEY] = bridge;
  const host = window[HOST_KEY];
  host?.announce();
  let lastDataKey = '';
  let lastHeatmapKey = JSON.stringify(heatmapOf(store));
  let lastPanelsKey = JSON.stringify(panelsOf(store).map(panel => panel.active));
  store.subscribe((state, changed) => {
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
