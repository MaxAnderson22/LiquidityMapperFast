export const LIQUICHART_BRIDGE_VERSION = 1 as const;
export const LIQUICHART_BRIDGE_ORIGIN = 'http://127.0.0.1:8787' as const;

export const LIQUICHART_TIMEFRAMES = ['1m', '5m', '15m', '30m', '1h', '4h', '1d'] as const;
export type LiquiChartTimeframe = typeof LIQUICHART_TIMEFRAMES[number];

export type LiquiChartBridgeCommand = 'get_state' | 'get_assets' | 'get_markets' | 'set_coin' | 'set_market' | 'set_timeframe';

export interface LiquiChartBridgeRequest {
  protocol: 'liquichart.bridge';
  version: typeof LIQUICHART_BRIDGE_VERSION;
  origin: string;
  id: string;
  command: LiquiChartBridgeCommand;
  params?: { coin?: unknown; market?: unknown; timeframe?: unknown };
}

export interface LiquiChartBridgeAsset { coin: string; volumeUsd: number; price: number }
export interface LiquiChartBridgeMarket { id: string; venue: string; symbol: string; marketType: string; base: string; quote: string }

export interface LiquiChartBridgeState {
  coin: string;
  market: string;
  timeframe: LiquiChartTimeframe;
  selectionConfirmed: true;
  data: { status: 'loading' | 'ready'; market: string; timeframe: LiquiChartTimeframe; candles: number };
}

export interface LiquiChartBridgeResponse {
  protocol: 'liquichart.bridge';
  version: typeof LIQUICHART_BRIDGE_VERSION;
  origin: string;
  id: string;
  ok: boolean;
  state?: LiquiChartBridgeState;
  assets?: LiquiChartBridgeAsset[];
  markets?: LiquiChartBridgeMarket[];
  reload?: boolean;
  selectionConfirmed?: boolean;
  error?: { code: string; message: string };
}

export interface LiquiChartBridgeEvent {
  protocol: 'liquichart.bridge';
  version: typeof LIQUICHART_BRIDGE_VERSION;
  origin: string;
  event: 'ready' | 'state_changed';
  state: LiquiChartBridgeState;
  markets?: LiquiChartBridgeMarket[];
}
