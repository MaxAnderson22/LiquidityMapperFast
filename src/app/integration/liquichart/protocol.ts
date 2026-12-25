export const LIQUICHART_BRIDGE_VERSION = 1 as const;
export const LIQUICHART_BRIDGE_ORIGIN = 'http://127.0.0.1:8787' as const;

export const LIQUICHART_TIMEFRAMES = ['1m', '5m', '15m', '30m', '1h', '4h', '1d'] as const;
export type LiquiChartTimeframe = typeof LIQUICHART_TIMEFRAMES[number];

export type LiquiChartBridgeCommand = 'get_state' | 'get_assets' | 'get_markets' | 'set_coin' | 'set_market' | 'set_timeframe' |
  'get_heatmap' | 'set_heatmap_source' | 'set_heatmap_style' | 'set_heatmap_contrast' | 'set_heatmap_scale' |
  'set_heatmap_lit' | 'set_heatmap_auto' | 'set_heatmap_smooth' | 'get_panels' | 'get_panel_state' | 'set_panel' |
  'get_chart_tools' | 'get_chart_tool_state' | 'set_chart_tool' |
  'get_alerts' | 'get_alert_state' | 'set_alert' | 'set_wave_strength' |
  'get_visual_settings' | 'set_scope' | 'set_chart_type' | 'set_candle_color' | 'set_extreme_tags' |
  'set_theme' | 'set_language' | 'set_time_zone' | 'set_units' |
  'get_navigation' | 'navigation_recenter' | 'navigation_goto' | 'navigation_pan' | 'navigation_zoom' | 'replay_playing' | 'replay_speed' | 'replay_live' |
  'get_layout' | 'layout_maximize' | 'layout_flow_tab' | 'layout_order' | 'layout_height' | 'layout_dock' | 'layout_width' |
  'layout_apply_preset' | 'layout_apply_saved' | 'layout_save' | 'layout_update' | 'layout_rename' | 'layout_duplicate' | 'layout_remove' |
  'get_drawings' | 'draw_arm' | 'draw_cancel' | 'draw_find' | 'draw_duplicate' | 'draw_remove' | 'draw_lock' | 'draw_hide' | 'draw_text' | 'draw_color' | 'draw_width' | 'draw_dashed' |
  'draw_magnet' | 'draw_undo' | 'draw_redo' | 'draw_inspect' | 'range_arm' | 'range_stop' |
  'get_panel_settings' | 'set_flow_setting' | 'set_book_setting' | 'set_depth_setting' |
  'set_remaining_panel_setting' | 'set_tool_setting' | 'set_alert_setting' | 'test_alert_sound' |
  import('./scripts.ts').ScriptCommand | import('./notify.ts').NotifyCommand;
export type LiquiChartPanelId = 'cvd' | 'book' | 'profile' | 'depth' | 'oi' | 'sizes' | 'ls' | 'stats' | 'volume' | 'delta' | 'lt' | 'funding';
export interface LiquiChartBridgePanel { id: LiquiChartPanelId; label: string; active: boolean }
export type LiquiChartChartToolId = 'footprint' | 'trades' | 'liquidations' | 'liqLevels' | 'positions' | 'absorption' | 'traded' | 'tpo' | 'keyLevels' | 'vwap' | 'scripts';
export interface LiquiChartBridgeChartTool { id: LiquiChartChartToolId; label: string; available: boolean; active: boolean; reason?: 'service_unavailable' | 'not_offered' | 'plus_required' | 'btc_only' }
export type LiquiChartAlertId = 'highlights' | 'sounds' | 'waves';
export interface LiquiChartBridgeAlert { id: LiquiChartAlertId; label: string; active: boolean; available: boolean; status?: 'locked' | 'running' | 'off' }
export interface LiquiChartBridgeVisualSettings {
  scope: 'all' | 'spot' | 'perp';
  chartType: 'candles' | 'outline' | 'bars' | 'line' | 'hidden';
  candleColors: { up: { body?: string; border?: string; wick?: string }; down: { body?: string; border?: string; wick?: string } };
  extremeTags: boolean;
  themeChoice: string;
  theme: string;
  themes: { id: string; label: string }[];
  languageChoice: string;
  effectiveLanguage: string;
  languages: { id: string; label: string }[];
  timeZone: 'local' | 'utc';
  units: 'usd' | 'coin';
}

export interface LiquiChartBridgeRequest {
  protocol: 'liquichart.bridge';
  version: typeof LIQUICHART_BRIDGE_VERSION;
  origin: string;
  id: string;
  command: LiquiChartBridgeCommand;
  params?: { coin?: unknown; market?: unknown; timeframe?: unknown; source?: unknown; style?: unknown; contrast?: unknown; scale?: unknown; lit?: unknown; auto?: unknown; smooth?: unknown; panel?: unknown; tool?: unknown; alert?: unknown; active?: unknown; strength?: unknown; scope?: unknown; chartType?: unknown; direction?: unknown; part?: unknown; color?: unknown; extremeTags?: unknown; theme?: unknown; language?: unknown; timeZone?: unknown; units?: unknown; pane?: unknown; view?: unknown; height?: unknown; width?: unknown; side?: unknown; id?: unknown; name?: unknown; newName?: unknown; withSettings?: unknown; playing?: unknown; speed?: unknown; magnet?: unknown; text?: unknown; dashed?: unknown; field?: unknown; value?: unknown; options?: unknown; confirm?: unknown; token?: unknown; enabled?: unknown; channel?: unknown; category?: unknown; mode?: unknown; price?: unknown };
}

export interface LiquiChartBridgeAsset { coin: string; volumeUsd: number; price: number }
export interface LiquiChartBridgeMarket { id: string; venue: string; symbol: string; marketType: string; base: string; quote: string }
export interface LiquiChartBridgeHeatmap {
  source: string;
  sources: string[];
  style: 'size' | 'sides';
  contrast: number;
  scale: 'classic' | 'apart' | 'walls';
  lit: number;
  auto: boolean;
  smooth: 'auto' | 'off';
}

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
  heatmap?: LiquiChartBridgeHeatmap;
  panels?: LiquiChartBridgePanel[];
  panel?: LiquiChartBridgePanel;
  chartTools?: LiquiChartBridgeChartTool[];
  chartTool?: LiquiChartBridgeChartTool;
  alerts?: LiquiChartBridgeAlert[];
  alert?: LiquiChartBridgeAlert;
  waveStrength?: number;
  visual?: LiquiChartBridgeVisualSettings;
  reload?: boolean;
  selectionConfirmed?: boolean;
  navigation?: Record<string, unknown>;
  layout?: Record<string, unknown>;
  drawings?: Record<string, unknown>;
  panelSettings?: import('./panel-settings.ts').PanelSettingsState;
  soundTest?: { kind: string; id: string; side: string; accepted: true };
  scripts?: Record<string, unknown>;
  scriptResult?: Record<string, unknown>;
  scriptFile?: string;
  notify?: Record<string, unknown>;
  notifyResult?: Record<string, unknown>;
  error?: { code: string; message: string };
}

export interface LiquiChartBridgeEvent {
  protocol: 'liquichart.bridge';
  version: typeof LIQUICHART_BRIDGE_VERSION;
  origin: string;
  event: 'ready' | 'state_changed' | 'heatmap_changed' | 'panels_changed' | 'chart_tools_changed' | 'alerts_changed' | 'visual_changed' | 'navigation_changed' | 'layout_changed' | 'drawings_changed' | 'panel_settings_changed' | 'scripts_changed' | 'notify_changed';
  state?: LiquiChartBridgeState;
  markets?: LiquiChartBridgeMarket[];
  heatmap?: LiquiChartBridgeHeatmap;
  panels?: LiquiChartBridgePanel[];
  chartTools?: LiquiChartBridgeChartTool[];
  alerts?: LiquiChartBridgeAlert[];
  waveStrength?: number;
  visual?: LiquiChartBridgeVisualSettings;
  navigation?: Record<string, unknown>;
  layout?: Record<string, unknown>;
  drawings?: Record<string, unknown>;
  panelSettings?: import('./panel-settings.ts').PanelSettingsState;
  scripts?: Record<string, unknown>;
  notify?: Record<string, unknown>;
}
