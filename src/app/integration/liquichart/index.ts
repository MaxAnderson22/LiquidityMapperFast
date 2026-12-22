import { currentCoin } from '../../coin.ts';
import { TIMEFRAMES } from '../../hub.ts';
import type { Store } from '../../store.ts';
import {
  LIQUICHART_BRIDGE_ORIGIN,
  LIQUICHART_BRIDGE_VERSION,
  LIQUICHART_TIMEFRAMES,
  type LiquiChartBridgeEvent,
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
  return { coin: currentCoin().coin, market: store.state.marketId, timeframe };
};

const response = (request: LiquiChartBridgeRequest, origin: string, state?: LiquiChartBridgeState, error?: { code: string; message: string }): LiquiChartBridgeResponse => ({
  protocol: PROTOCOL, version: LIQUICHART_BRIDGE_VERSION, origin, id: request.id, ok: !error, ...(state ? { state } : {}), ...(error ? { error } : {}),
});

const invalid = (request: Partial<LiquiChartBridgeRequest>, origin: string, code: string, message: string): LiquiChartBridgeResponse => ({
  protocol: PROTOCOL, version: LIQUICHART_BRIDGE_VERSION, origin, id: typeof request.id === 'string' ? request.id : '', ok: false, error: { code, message },
});

function validRequest(value: unknown, origin: string): value is LiquiChartBridgeRequest {
  if (!value || typeof value !== 'object') return false;
  const request = value as Partial<LiquiChartBridgeRequest>;
  return request.protocol === PROTOCOL && request.version === LIQUICHART_BRIDGE_VERSION && request.origin === origin &&
    typeof request.id === 'string' && request.id.length > 0 && request.id.length <= 128 &&
    (request.command === 'get_state' || request.command === 'set_timeframe');
}

export function installLiquiChartBridge(store: Store): LiquiChartBridgePublic {
  const origin = window.location.origin;
  const dispatch = async (value: unknown): Promise<LiquiChartBridgeResponse> => {
    const candidate = (value && typeof value === 'object' ? value : {}) as Partial<LiquiChartBridgeRequest>;
    if (origin !== LIQUICHART_BRIDGE_ORIGIN) return invalid(candidate, origin, 'invalid_origin', 'The Mapper bridge only accepts its local origin.');
    if (!validRequest(value, origin)) return invalid(candidate, origin, 'invalid_request', 'Invalid bridge request or origin.');
    const request = value as LiquiChartBridgeRequest;
    try {
      if (request.command === 'get_state') return response(request, origin, stateOf(store));
      const timeframe = request.params?.timeframe;
      if (!isTimeframe(timeframe)) return response(request, origin, undefined, { code: 'invalid_timeframe', message: `timeframe must be one of ${LIQUICHART_TIMEFRAMES.join(', ')}` });
      store.set({ timeframe });
      return response(request, origin, stateOf(store));
    } catch (error) {
      return response(request, origin, undefined, { code: 'state_error', message: error instanceof Error ? error.message : String(error) });
    }
  };
  const bridge: LiquiChartBridgePublic = { dispatch };
  window[BRIDGE_KEY] = bridge;
  const host = window[HOST_KEY];
  host?.announce();
  store.subscribe((state, changed) => {
    if (!changed.has('timeframe') && !changed.has('marketId')) return;
    const event: LiquiChartBridgeEvent = { protocol: PROTOCOL, version: LIQUICHART_BRIDGE_VERSION, origin, event: 'state_changed', state: stateOf(store) };
    window[HOST_KEY]?.emit(event);
  });
  return bridge;
}
