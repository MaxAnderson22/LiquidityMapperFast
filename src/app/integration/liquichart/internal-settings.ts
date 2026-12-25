import { readHighlight, HIGHLIGHT_LIMITS } from '../../anomaly.ts';
import { readAbsorption, ABSORPTION_LIMITS } from '../../absorption.ts';
import { readDelta, PIVOTS } from '../../delta/settings.ts';
import { readFootprint } from '../../footprint/settings.ts';
import { FUNDING_VENUES, fundingVenueOf } from '../../funding.ts';
import { currentCoin } from '../../coin.ts';
import { readKeyLevels } from '../../keylevels/settings.ts';
import { liqLevelsUrl, readLiqLevels } from '../../liq-url.ts';
import { readLiquidations } from '../../liquidations.ts';
import { readSounds, DEPTH_RANGES } from '../../sound/rules.ts';
import { readStatOptions } from '../../stat-options.ts';
import { readTpo, TPO_BLOCKS } from '../../tpo/settings.ts';
import { readTraded, SHARES, ROW_MULTIPLES } from '../../traded/settings.ts';
import { readTrades, UNIT_MAX_S } from '../../trades/settings.ts';
import { readVwap, ROLLING_DAYS } from '../../vwap/settings.ts';
import { WHALE_BANDS_USD } from '../../../shared/print-sums.ts';
import { LT_HALF_LIVES } from '../../../shared/lt-sample.ts';
import { SIZE_MAX_USD } from '../../sizes.ts';
import type { Store } from '../../store.ts';
import type { Positions } from '../../positions/positions.ts';
import { POSITIONS_GROUPS } from '../../positions/model.ts';
import { LIVE_WINDOWS } from '../../positions/settings.ts';
import type { SettingControl, SettingSection } from './panel-settings.ts';

export type InternalBlock = 'remainingPanels' | 'tools' | 'advancedAlerts';
export type InternalSections = Record<string, SettingSection>;
export interface InternalSettingsState { remainingPanels: InternalSections; tools: InternalSections; advancedAlerts: InternalSections }
export interface InternalContext { positions: Positions | null }

const choice = (field: string, value: string | number, options: readonly (string | number)[], available = true): SettingControl =>
  ({ field, value, kind: 'choice', options, available });
const toggle = (field: string, value: boolean, available = true): SettingControl => ({ field, value, kind: 'toggle', available });
const number = (field: string, value: number, min: number, max: number, step: number, available = true): SettingControl =>
  ({ field, value, kind: 'number', min, max, step, available });
const section = (id: string, controls: SettingControl[], available = true, reason?: string): SettingSection =>
  ({ id, available, ...(reason ? { reason } : {}), controls: controls.map(c => ({ ...c, available: available && c.available })) });

export function internalSettingsOf(store: Store, context: InternalContext): InternalSettingsState {
  const s = store.state, liqAvailable = !!liqLevelsUrl();
  const listedFunding = FUNDING_VENUES.filter(venue => !!currentCoin().markets[venue]);
  const remainingPanels: InternalSections = {
    profile: section('profile', [], s.show.profile, 'no_internal_settings'),
    oi: section('oi', [choice('oiChange', s.oiChange, ['who', 'net']), toggle('oiTable', s.oiTable)], s.show.oi, 'panel_closed'),
    sizes: section('sizes', [choice('sizeBars', s.sizeBars, ['delta', 'split']), toggle('sizesTable', s.sizesTable)], s.show.sizes, 'panel_closed'),
    ls: section('ls', [choice('lsMetric', s.lsMetric, ['accounts', 'topAccounts', 'topPositions']), toggle('lsExchanges', s.lsExchanges),
      choice('lsHl', s.lsHl, ['groups', 'fixed', 'pnl', 'size', 'off']), choice('lsHlUnit', s.lsHlUnit, ['wallets', 'usd']), toggle('lsTable', s.lsTable)], s.show.ls, 'panel_closed'),
    stats: section('stats', [number('imbRatio', s.barStatOptions.imbRatio, 1, 100, 0.5),
      number('imbMinUsd', s.barStatOptions.imbMinUsd, 0, 1e12, 1000), number('stackedN', s.barStatOptions.stackedN, 2, 50, 1),
      toggle('imbZeros', s.barStatOptions.imbZeros), number('retailUsd', s.barStatOptions.retailUsd, 25000, SIZE_MAX_USD, 1000),
      number('whaleUsd', s.barStatOptions.whaleUsd, 25000, SIZE_MAX_USD, 1000), choice('oiUnits', s.barStatOptions.oiUnits, ['base', 'usd']),
      choice('cells', s.barStatOptions.cells, ['filled', 'unusual', 'line', 'text']), toggle('grouped', s.barStatOptions.grouped),
      choice('cvdFrom', s.barStatOptions.cvdFrom, ['view', 'day'])], s.show.stats, 'panel_closed'),
    volume: section('volume', [], s.show.volume, 'no_internal_settings'),
    delta: section('delta', [choice('style', s.delta.style, ['bars', 'candles', 'nlns']), choice('reset', s.delta.reset, ['none', 'day', 'week']),
      toggle('divergence', s.delta.divergence), choice('pivot', s.delta.pivot, PIVOTS), choice('nlns', s.delta.nlns, ['net', 'split']),
      toggle('deltaTable', s.deltaTable)], s.show.delta, 'panel_closed'),
    lt: section('lt', [choice('view', s.lt.view, ['lines', 'imbalance']), choice('halfLifeBp', s.lt.halfLifeBp, LT_HALF_LIVES),
      number('minUsd', s.lt.minUsd, 0, SIZE_MAX_USD, 1000), number('maxUsd', s.lt.maxUsd, 0, SIZE_MAX_USD, 1000),
      toggle('average', s.lt.average), toggle('ltTable', s.ltTable)], s.show.lt, 'panel_closed'),
    funding: section('funding', [{ ...choice('fundingVenue', s.fundingVenue, [
      ...(listedFunding.length >= 2 ? ['all'] : []), ...listedFunding]),
      effective: s.fundingVenue === 'all' && listedFunding.length >= 2 ? 'all' : fundingVenueOf(s.fundingVenue, v => listedFunding.includes(v)) ?? '' },
      toggle('fundingTable', s.fundingTable)], s.show.funding && listedFunding.length > 0,
    listedFunding.length ? 'panel_closed' : 'market_unavailable'),
  };
  const tools: InternalSections = {
    footprint: section('footprint', [choice('text', s.footprint.text, ['split', 'delta', 'total', 'none']), toggle('diagonal', s.footprint.diagonal),
      toggle('zones', s.footprint.zones), toggle('nakedPoc', s.footprint.nakedPoc), choice('markets', s.footprint.markets, ['chart', 'all', 'custom']),
      choice('widths', s.footprint.widths, ['linear', 'sqrt', 'log'])], s.show.footprint, 'tool_closed'),
    trades: section('trades', [choice('mode', s.trades.mode, ['trades', 'both', 'liquidations']), number('unit', s.trades.unit, 0, UNIT_MAX_S, 1),
      number('minUsd', s.trades.minUsd, 0, SIZE_MAX_USD, 1000), number('liqMinUsd', s.trades.liqMinUsd, 100, SIZE_MAX_USD, 100),
      choice('side', s.trades.side, ['both', 'buy', 'sell']), toggle('group', s.trades.group), toggle('pinLiq', s.trades.pinLiq)],
      s.show.cvd && s.flowView === 'trades', 'tool_closed'),
    liquidations: section('liquidations', [toggle('on', s.liquidations.on), number('minUsd', s.liquidations.minUsd, 100, SIZE_MAX_USD, 100),
      choice('side', s.liquidations.side, ['both', 'long', 'short']), number('scale', s.liquidations.scale, 0.5, 2, 0.1),
      toggle('labels', s.liquidations.labels)]),
    liqLevels: section('liqLevels', [toggle('on', s.liqLevels.on), toggle('column', s.liqLevels.column), toggle('liq', s.liqLevels.liq),
      toggle('stops', s.liqLevels.stops), toggle('takes', s.liqLevels.takes), choice('group', s.liqLevels.group, ['all', 'profitable', 'losing']),
      choice('scale', s.liqLevels.scale, ['auto', 'one', 'own']), toggle('apart', s.liqLevels.apart)], liqAvailable, 'service_unavailable'),
    positions: section('positions', context.positions ? [choice('view', context.positions.prefs.value.view, ['positions', 'flow']),
      choice('group', context.positions.prefs.value.group, POSITIONS_GROUPS),
      toggle('table', context.positions.prefs.value.table), number('minUsd', context.positions.prefs.value.minUsd, 0, SIZE_MAX_USD, 1000),
      choice('groupsSplit', context.positions.prefs.value.groupsSplit, ['pnl', 'size']),
      choice('liveMinutes', context.positions.prefs.value.liveMinutes, LIVE_WINDOWS),
      toggle('all8', context.positions.prefs.value.all8)] : [], !!context.positions, 'service_unavailable'),
    absorption: section('absorption', [toggle('on', s.absorption.on), choice('mode', s.absorption.mode, ['auto', 'fixed']),
      number('k', s.absorption.k, ABSORPTION_LIMITS.k.min, ABSORPTION_LIMITS.k.max, ABSORPTION_LIMITS.k.step, s.absorption.mode === 'auto'),
      number('sdMinutes', s.absorption.sdMinutes, 1, 1440, 1, s.absorption.mode === 'auto'),
      number('fixedUsd', s.absorption.fixedUsd, ABSORPTION_LIMITS.fixedUsd.min, ABSORPTION_LIMITS.fixedUsd.max, 1000, s.absorption.mode === 'fixed'),
      toggle('volume', s.absorption.volume)]),
    traded: section('traded', [choice('bars', s.traded.bars, ['split', 'delta']), toggle('emphasis', s.traded.emphasis),
      toggle('valueArea', s.traded.valueArea), choice('share', s.traded.share, SHARES), choice('rows', s.traded.rows, ROW_MULTIPLES),
      number('count', s.traded.count, 1, 20, 1), toggle('poc', s.traded.poc),
      toggle('va', s.traded.va), toggle('labels', s.traded.labels), toggle('tags', s.traded.tags),
      toggle('windowLines', s.traded.windowLines), choice('source', s.traded.source, ['recorded', 'candles']),
      toggle('naked', s.traded.naked), toggle('carry', s.traded.carry), choice('columns', s.traded.columns, ['chart', 'anchor'])], s.show.traded, 'tool_closed'),
    tpo: section('tpo', [toggle('on', s.tpo.on), choice('period', s.tpo.period, ['day', 'week', 'sessions']),
      choice('block', s.tpo.block, TPO_BLOCKS), number('count', s.tpo.count, 0, 20, 1), choice('source', s.tpo.source, ['chart', 'chosen']),
      choice('look', s.tpo.look, ['auto', 'blocks', 'letters']), choice('colour', s.tpo.colour, ['time', 'count']),
      number('share', s.tpo.share, 50, 90, 1), toggle('unfold', s.tpo.unfold), toggle('hollow', s.tpo.hollow),
      toggle('ib', s.tpo.ib), toggle('calls', s.tpo.calls), toggle('stats', s.tpo.stats), toggle('lines', s.tpo.lines)], s.tpo.on, 'tool_closed'),
    keyLevels: section('keyLevels', [toggle('on', s.keyLevels.on), toggle('untouched', s.keyLevels.untouched),
      toggle('labels', s.keyLevels.labels), toggle('tags', s.keyLevels.tags),
      ...(['day', 'week', 'month'] as const).flatMap(period => (['prev', 'mid', 'open', 'sofar'] as const).map(field =>
        toggle(`${period}.${field}`, s.keyLevels[period][field])))], s.keyLevels.on, 'tool_closed'),
    vwap: section('vwap', [toggle('on', s.vwap.on), toggle('session', s.vwap.session), choice('period', s.vwap.period, ['day', 'week', 'month']),
      choice('bands', s.vwap.bands, [0, 1, 2]), toggle('labels', s.vwap.labels), toggle('tags', s.vwap.tags),
      toggle('whale', s.vwap.whale), choice('whaleUsd', s.vwap.whaleUsd, WHALE_BANDS_USD),
      ...ROLLING_DAYS.map(days => toggle(`rolling.${days}`, s.vwap.rolling.includes(days))),
      choice('source', s.vwap.source, ['chart', 'chosen'])], s.vwap.on, 'tool_closed'),
  };
  const advancedAlerts: InternalSections = {
    highlights: section('highlights', [toggle('on', s.highlight.on), number('mult', s.highlight.mult, HIGHLIGHT_LIMITS.mult.min, HIGHLIGHT_LIMITS.mult.max, HIGHLIGHT_LIMITS.mult.step),
      number('length', s.highlight.length, HIGHLIGHT_LIMITS.length.min, HIGHLIGHT_LIMITS.length.max, HIGHLIGHT_LIMITS.length.step)]),
    sounds: section('sounds', [toggle('on', s.sounds.on), number('volume', s.sounds.volume, 0, 1, 0.05),
      choice('scope', s.sounds.scope, ['all', 'spot', 'perp']), choice('tradeSide', s.sounds.tradeSide, ['both', 'buy', 'sell']),
      toggle('barChime', s.sounds.barChime), toggle('liquidations.on', s.sounds.liquidations.on),
      choice('liquidations.side', s.sounds.liquidations.side, ['both', 'long', 'short']),
      ...s.sounds.tiers.flatMap(tier => [toggle(`tiers.${tier.id}.on`, tier.on), number(`tiers.${tier.id}.usd`, tier.usd, 25000, 1e9, 1000)]),
      ...s.sounds.liquidations.tiers.flatMap(tier => [toggle(`liquidations.tiers.${tier.id}.on`, tier.on),
        number(`liquidations.tiers.${tier.id}.usd`, tier.usd, 100, 1e9, 100)]),
      toggle('panels.flow.burst', s.sounds.panels.flow.burst), number('panels.flow.usd', s.sounds.panels.flow.usd, 100000, 1e9, 1000),
      number('panels.flow.sensitivity', s.sounds.panels.flow.sensitivity, 2, 10, 0.5),
      toggle('panels.bars.delta', s.sounds.panels.bars.delta), number('panels.bars.usd', s.sounds.panels.bars.usd, 100000, 1e9, 1000),
      toggle('panels.book.wall', s.sounds.panels.book.wall), number('panels.book.usd', s.sounds.panels.book.usd, 500000, 5e9, 1000),
      toggle('panels.depth.imbalance', s.sounds.panels.depth.imbalance), number('panels.depth.pct', s.sounds.panels.depth.pct, 30, 95, 1),
      toggle('panels.depthPane.extreme', s.sounds.panels.depthPane.extreme), choice('panels.depthPane.range', s.sounds.panels.depthPane.range, DEPTH_RANGES),
      number('panels.depthPane.pct', s.sounds.panels.depthPane.pct, 90, 99.9, 0.1),
      number('panels.depthPane.hours', s.sounds.panels.depthPane.hours, 2, 12, 1), toggle('panels.oi.jump', s.sounds.panels.oi.jump)]),
  };
  return { remainingPanels, tools, advancedAlerts };
}

export function setInternalSetting(store: Store, context: InternalContext, block: InternalBlock, id: string, field: string, value: unknown): string | null {
  const before = internalSettingsOf(store, context)[block][id];
  const control = before?.controls.find(c => c.field === field);
  if (!control || !control.available) return 'setting_unavailable';
  if (control.kind === 'toggle' ? typeof value !== 'boolean' : control.kind === 'choice' ? !control.options?.includes(value as string | number) :
    typeof value !== 'number' || !Number.isFinite(value) || value < control.min! || value > control.max!) return 'invalid_value';
  const s = store.state;
  if (block === 'remainingPanels') {
    if (id === 'oi' && field === 'oiChange') store.set({ oiChange: value as typeof s.oiChange });
    else if (id === 'sizes' && field === 'sizeBars') store.set({ sizeBars: value as typeof s.sizeBars });
    else if (id === 'ls' && field === 'lsMetric') store.set({ lsMetric: value as typeof s.lsMetric });
    else if (id === 'ls' && field === 'lsHl') store.set({ lsHl: value as typeof s.lsHl });
    else if (id === 'ls' && field === 'lsHlUnit') store.set({ lsHlUnit: value as typeof s.lsHlUnit });
    else if (id === 'delta' && field !== 'deltaTable') store.set({ delta: readDelta({ ...s.delta, [field]: value }) });
    else if (id === 'lt' && field !== 'ltTable') store.set({ lt: { ...s.lt, [field]: value } });
    else if (id === 'stats') store.set({ barStatOptions: readStatOptions({ ...s.barStatOptions, [field]: value }) });
    else if (id === 'funding' && field === 'fundingVenue') store.set({ fundingVenue: value as typeof s.fundingVenue });
    else if (id === 'funding' && field === 'fundingTable') store.set({ fundingTable: value as boolean });
    else if (id === 'oi' && field === 'oiTable') store.set({ oiTable: value as boolean });
    else if (id === 'sizes' && field === 'sizesTable') store.set({ sizesTable: value as boolean });
    else if (id === 'ls' && field === 'lsExchanges') store.set({ lsExchanges: value as boolean });
    else if (id === 'ls' && field === 'lsTable') store.set({ lsTable: value as boolean });
    else if (id === 'delta' && field === 'deltaTable') store.set({ deltaTable: value as boolean });
    else if (id === 'lt' && field === 'ltTable') store.set({ ltTable: value as boolean });
    else return 'setting_unavailable';
  } else if (block === 'tools') {
    if (id === 'footprint') store.set({ footprint: readFootprint({ ...s.footprint, [field]: value }) });
    else if (id === 'trades') store.set({ trades: readTrades({ ...s.trades, [field]: value }) });
    else if (id === 'liquidations') store.set({ liquidations: readLiquidations({ ...s.liquidations, [field]: value }) });
    else if (id === 'liqLevels') store.set({ liqLevels: readLiqLevels({ ...s.liqLevels, [field]: value }) });
    else if (id === 'positions' && context.positions) context.positions.prefs.set({ [field]: value,
      ...(field === 'view' ? { viewPicked: true } : {}) });
    else if (id === 'absorption') store.set({ absorption: readAbsorption({ ...s.absorption, [field]: value }) });
    else if (id === 'traded') store.set({ traded: readTraded({ ...s.traded, [field]: value }) });
    else if (id === 'tpo') store.set({ tpo: readTpo({ ...s.tpo, [field]: value }) });
    else if (id === 'keyLevels') {
      const [period, part] = field.split('.');
      if (period === 'day' || period === 'week' || period === 'month') store.set({ keyLevels: readKeyLevels({ ...s.keyLevels, [period]: { ...s.keyLevels[period], [part!]: value } }) });
      else store.set({ keyLevels: readKeyLevels({ ...s.keyLevels, [field]: value }) });
    } else if (id === 'vwap') {
      if (field.startsWith('rolling.')) {
        const days = Number(field.slice(8));
        store.set({ vwap: readVwap({ ...s.vwap, rolling: ROLLING_DAYS.filter(d => d === days ? value : s.vwap.rolling.includes(d)) }) });
      } else store.set({ vwap: readVwap({ ...s.vwap, [field]: value }) });
    }
    else return 'setting_unavailable';
  } else if (id === 'highlights') store.set({ highlight: readHighlight({ ...s.highlight, [field]: value }) });
  else if (id === 'sounds') {
    const path = field.split('.');
    if (path[0] === 'tiers') store.set({ sounds: readSounds({ ...s.sounds, tiers: s.sounds.tiers.map(t => t.id === path[1] ? { ...t, [path[2]!]: value } : t) }) });
    else if (path[0] === 'liquidations' && path[1] === 'tiers') store.set({ sounds: readSounds({ ...s.sounds, liquidations: {
      ...s.sounds.liquidations, tiers: s.sounds.liquidations.tiers.map(t => t.id === path[2] ? { ...t, [path[3]!]: value } : t) } }) });
    else if (path[0] === 'liquidations') store.set({ sounds: readSounds({ ...s.sounds, liquidations: { ...s.sounds.liquidations, [path[1]!]: value } }) });
    else if (path[0] === 'panels' && path[1] && path[2]) {
      const panels = s.sounds.panels;
      if (path[1] === 'flow') store.set({ sounds: readSounds({ ...s.sounds, panels: { ...panels, flow: { ...panels.flow, [path[2]]: value } } }) });
      else if (path[1] === 'bars') store.set({ sounds: readSounds({ ...s.sounds, panels: { ...panels, bars: { ...panels.bars, [path[2]]: value } } }) });
      else if (path[1] === 'book') store.set({ sounds: readSounds({ ...s.sounds, panels: { ...panels, book: { ...panels.book, [path[2]]: value } } }) });
      else if (path[1] === 'depth') store.set({ sounds: readSounds({ ...s.sounds, panels: { ...panels, depth: { ...panels.depth, [path[2]]: value } } }) });
      else if (path[1] === 'depthPane') store.set({ sounds: readSounds({ ...s.sounds, panels: { ...panels, depthPane: { ...panels.depthPane, [path[2]]: value } } }) });
      else if (path[1] === 'oi') store.set({ sounds: readSounds({ ...s.sounds, panels: { ...panels, oi: { ...panels.oi, [path[2]]: value } } }) });
    }
    else store.set({ sounds: readSounds({ ...s.sounds, [field]: value }) });
  } else return 'setting_unavailable';
  const after = internalSettingsOf(store, context)[block][id]?.controls.find(c => c.field === field);
  return after?.value === value ? null : 'not_confirmed';
}
