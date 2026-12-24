import { isPhone } from '../../device.ts';
import type { DrawController } from '../../draw/controller.ts';
import { DRAW_COLORS, DRAW_KINDS, DRAW_WIDTHS, MAX_TEXT, type DrawKind } from '../../draw/model.ts';
import { MAGNET_MODES } from '../../draw/magnet.ts';
import type { Layout } from '../../layout.ts';
import { loadLayouts, cleanName } from '../../layouts/layouts.ts';
import type { LayoutActions } from '../../layouts/actions.ts';
import { WIDTH_LIMITS, STRIP_PANES, type SidePaneId } from '../../layouts/dock-model.ts';
import { PRESETS } from '../../layouts/presets.ts';
import { REPLAY_SPEEDS, pageNow, replayView, replaying } from '../../replay/clock.ts';
import type { ReplayBar } from '../../replay/bar.ts';
import type { RangeTool } from '../../range/tool.ts';
import type { Store } from '../../store.ts';
import type { HeatPane } from '../../panes/heat-pane.ts';
import type { Toolbar } from '../../toolbar.ts';

export const EXTENDED_COMMANDS = [
  'get_navigation', 'navigation_recenter', 'navigation_goto', 'navigation_pan', 'navigation_zoom', 'replay_playing', 'replay_speed', 'replay_live',
  'get_layout', 'layout_maximize', 'layout_flow_tab', 'layout_order', 'layout_height', 'layout_dock', 'layout_width',
  'layout_apply_preset', 'layout_apply_saved', 'layout_save', 'layout_update', 'layout_rename', 'layout_duplicate', 'layout_remove',
  'get_drawings', 'draw_arm', 'draw_cancel', 'draw_find', 'draw_duplicate', 'draw_remove', 'draw_lock', 'draw_hide', 'draw_text', 'draw_color', 'draw_width', 'draw_dashed',
  'draw_magnet', 'draw_undo', 'draw_redo', 'draw_inspect', 'range_arm', 'range_stop',
] as const;

export type ExtendedCommand = typeof EXTENDED_COMMANDS[number];
export const isExtendedCommand = (value: unknown): value is ExtendedCommand =>
  typeof value === 'string' && (EXTENDED_COMMANDS as readonly string[]).includes(value);

export interface ExtendedContext {
  heat: HeatPane; toolbar: Toolbar; replay: ReplayBar; arrange: Layout; layouts: LayoutActions;
  draw: DrawController; range: RangeTool;
}

export interface ExtendedResult {
  navigation?: Record<string, unknown>; layout?: Record<string, unknown>; drawings?: Record<string, unknown>;
  error?: { code: string; message: string };
}

const fail = (code: string, message = code): ExtendedResult => ({ error: { code, message } });
const string = (value: unknown): value is string => typeof value === 'string';
const bool = (value: unknown): value is boolean => typeof value === 'boolean';
const integer = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;

export function navigationOf(store: Store, c: ExtendedContext): Record<string, unknown> {
  return { available: c.heat.plotW > 0 && c.heat.plotH > 0, t0: c.heat.view.t0, t1: c.heat.view.t1,
    replay: replayView(), replayMoment: replaying() ? pageNow() : null };
}

export function layoutOf(store: Store, c: ExtendedContext): Record<string, unknown> {
  const a = c.arrange.arrangement();
  return { available: !isPhone(), maximized: c.arrange.maximized, canMax: a.order.filter(id => id === c.arrange.maximized || (c.arrange.canMaximize() && c.arrange.canMax(id))),
    order: a.order, heights: a.heights, sideW: a.sideW, flowW: a.flowW, dock: a.dock, flowView: store.state.flowView,
    presets: PRESETS.map(p => ({ id: p.id, label: p.name() })),
    saved: loadLayouts().map(l => l.name), active: c.layouts.activeName(), modified: c.layouts.modified() };
}

export function drawingsOf(store: Store, c: ExtendedContext): Record<string, unknown> {
  const d = c.draw;
  return { readOnly: d.readOnly, tool: d.tool, selected: d.selected, canUndo: d.canUndo, canRedo: d.canRedo,
    magnet: store.state.draw.magnet, rangeArmed: c.range.armed, rangeSelected: store.state.range !== null,
    drawings: d.list().map(item => ({ id: item.id, kind: item.kind, locked: item.locked, hidden: item.hidden, style: item.style,
      text: item.text ?? '', inspectable: item.kind === 'level' || item.kind === 'zone' })),
    tools: DRAW_KINDS };
}

// This wrapper keeps the bridge's three sections independent of the controllers' construction order.
export function extendedOf(store: Store, c: ExtendedContext, command: ExtendedCommand, p: Record<string, unknown>): ExtendedResult {
  if (command.startsWith('navigation_') || command.startsWith('replay_') || command === 'get_navigation') {
    if (command === 'get_navigation') return { navigation: navigationOf(store, c) };
    if (command.startsWith('navigation_') && !(c.heat.plotW > 0 && c.heat.plotH > 0)) return fail('unavailable');
    if (command === 'navigation_goto') { c.toolbar.openGoTo(); return { navigation: navigationOf(store, c) }; }
    if (command === 'navigation_recenter') c.toolbar.onRecenter();
    else if (command === 'navigation_pan') {
      if (p.direction !== 'left' && p.direction !== 'right' && p.direction !== 'up' && p.direction !== 'down') return fail('invalid_direction');
      c.heat.panStep(p.direction);
    }
    else if (command === 'navigation_zoom') {
      if (p.direction !== 'in' && p.direction !== 'out') return fail('invalid_direction');
      c.heat.zoomStep(p.direction === 'in' ? 1 : -1);
    } else if (command === 'replay_live') {
      if (replaying()) c.replay.stop(); else c.toolbar.onRecenter();
    } else if (command === 'replay_playing') {
      if (!bool(p.playing) || !replaying()) return fail('replay_unavailable');
      c.replay.setPlaying(p.playing);
    } else if (command === 'replay_speed') {
      if (!REPLAY_SPEEDS.some(s => s === p.speed) || !replaying()) return fail('invalid_replay_speed');
      c.replay.setSpeed(p.speed as typeof REPLAY_SPEEDS[number]);
    }
    return { navigation: navigationOf(store, c) };
  }
  if (command.startsWith('layout_') || command === 'get_layout') {
    if (command === 'get_layout') return { layout: layoutOf(store, c) };
    if (command === 'layout_flow_tab') {
      if (p.view !== 'flow' && p.view !== 'sizes' && p.view !== 'trades') return fail('invalid_tab');
      store.set({ flowView: p.view });
      return { layout: layoutOf(store, c) };
    }
    if (isPhone()) return fail('layout_unavailable_on_phone');
    const a = c.arrange.arrangement();
    if (command === 'layout_maximize') {
      if (!string(p.pane) || !a.order.includes(p.pane) || (p.pane !== c.arrange.maximized && !c.arrange.canMaximize()) || !c.arrange.toggleMax(p.pane)) return fail('pane_unavailable');
    } else if (command === 'layout_order') {
      if (!string(p.pane) || !(p.pane in a.heights) || (p.direction !== 'up' && p.direction !== 'down')) return fail('invalid_pane');
      const order = [...a.order], fixed = order.filter(id => id in a.heights), at = fixed.indexOf(p.pane), target = at + (p.direction === 'up' ? -1 : 1);
      if (at < 0 || target < 0 || target >= fixed.length) return fail('edge_of_order');
      const other = fixed[target]!;
      [order[order.indexOf(p.pane)], order[order.indexOf(other)]] = [other, p.pane];
      c.arrange.apply({ ...a, order });
    } else if (command === 'layout_height') {
      const spec = STRIP_PANES.find(x => x.id === p.pane);
      if (!spec || !integer(p.height, spec.min, 2000) || !(spec.id in a.heights)) return fail('invalid_height');
      c.arrange.setPaneHeight(spec.id, p.height);
    } else if (command === 'layout_dock') {
      if ((p.pane !== 'cvd' && p.pane !== 'book') || (p.side !== 'left' && p.side !== 'right')) return fail('invalid_dock');
      c.arrange.moveSidePane(p.pane as SidePaneId, p.side);
    } else if (command === 'layout_width') {
      if ((p.side !== 'left' && p.side !== 'right') || !integer(p.width, WIDTH_LIMITS.min, WIDTH_LIMITS.max) || !a.dock) return fail('invalid_width');
      c.arrange.apply({ ...a, dock: { ...a.dock, [p.side === 'left' ? 'leftW' : 'rightW']: p.width } });
    } else if (command === 'layout_apply_preset') {
      const preset = PRESETS.find(x => x.id === p.id); if (!preset) return fail('unknown_layout');
      c.layouts.applyPreset(preset);
    } else if (command === 'layout_apply_saved') {
      const saved = loadLayouts().find(x => x.name === p.name); if (!saved) return fail('unknown_layout');
      c.layouts.applySaved(saved);
    } else if (command === 'layout_save') {
      const name = cleanName(p.name); if (!name || name !== p.name || !bool(p.withSettings)) return fail('invalid_layout_name');
      if (loadLayouts().some(x => x.name.toLocaleLowerCase() === name.toLocaleLowerCase())) return fail('layout_exists');
      const saved = c.layouts.save(name, p.withSettings); if (!saved.ok) return fail(saved.why);
    } else if (command === 'layout_update') {
      if (!string(p.name) || !loadLayouts().some(x => x.name === p.name) || !c.layouts.update(p.name)) return fail('unknown_layout');
    } else if (command === 'layout_rename') {
      if (!string(p.name) || !loadLayouts().some(x => x.name === p.name) || !string(p.newName)) return fail('invalid_layout_name');
      const renamed = c.layouts.rename(p.name, p.newName); if (renamed !== 'ok') return fail(renamed);
    } else if (command === 'layout_duplicate') {
      if (!string(p.name) || !loadLayouts().some(x => x.name === p.name)) return fail('unknown_layout');
      const copied = c.layouts.duplicate(p.name); if (!copied.ok) return fail(copied.why);
    } else if (command === 'layout_remove') {
      if (!string(p.name) || !loadLayouts().some(x => x.name === p.name) || !c.layouts.remove(p.name)) return fail('unknown_layout');
    }
    return { layout: layoutOf(store, c) };
  }
  if (command === 'get_drawings') return { drawings: drawingsOf(store, c) };
  const d = c.draw;
  if (command === 'draw_magnet') {
    if (!MAGNET_MODES.some(x => x === p.magnet)) return fail('invalid_magnet');
    store.set({ draw: { ...store.state.draw, magnet: p.magnet as typeof MAGNET_MODES[number] } });
  } else if (command === 'range_arm') {
    if (d.placing) return fail('drawing_in_progress');
    c.range.arm();
  } else if (command === 'range_stop') c.range.stop();
  else if (command === 'draw_cancel') d.cancel();
  else if (command === 'draw_find') {
    if (!string(p.id) || !d.get(p.id) || (d.readOnly && d.get(p.id)?.hidden)) return fail('drawing_unavailable');
    d.find(p.id);
    if (d.selected !== p.id) return fail('selection_unavailable');
  }
  else {
    if (d.readOnly) return fail('drawings_read_only');
    if (command === 'draw_arm') {
      if (!DRAW_KINDS.some(x => x === p.tool)) return fail('invalid_draw_tool');
      d.arm(p.tool as DrawKind);
      if (d.tool !== p.tool) return fail('draw_tool_unavailable');
    } else if (command === 'draw_undo' || command === 'draw_redo') {
      if (!(command === 'draw_undo' ? d.undo() : d.redo())) return fail('history_unavailable');
    } else {
      if (!string(p.id) || !d.get(p.id)) return fail('drawing_unavailable');
      const before = d.get(p.id)!;
      if (command === 'draw_inspect') {
        if (before.kind !== 'level' && before.kind !== 'zone') return fail('inspection_unavailable');
        d.inspect(p.id);
      } else if (command === 'draw_duplicate') {
        const n = d.list().length; d.duplicate(p.id); if (d.list().length !== n + 1) return fail('duplicate_unavailable');
      } else if (command === 'draw_remove') {
        if (before.locked) return fail('drawing_locked');
        d.remove(p.id); if (d.get(p.id)) return fail('remove_unavailable');
      } else if (command === 'draw_color' || command === 'draw_width' || command === 'draw_dashed') {
        if (before.locked) return fail('drawing_locked');
        if (command === 'draw_color' && !DRAW_COLORS.some(x => x === p.color)) return fail('invalid_draw_color');
        if (command === 'draw_width' && !DRAW_WIDTHS.some(x => x === p.width)) return fail('invalid_draw_width');
        if (command === 'draw_dashed' && !bool(p.dashed)) return fail('invalid_draw_dash');
        const style = { ...before.style,
          ...(command === 'draw_color' ? { color: p.color as typeof DRAW_COLORS[number] } : {}),
          ...(command === 'draw_width' ? { width: p.width as typeof DRAW_WIDTHS[number] } : {}),
          ...(command === 'draw_dashed' ? { dashed: p.dashed as boolean } : {}) };
        d.update(p.id, { style });
        if (JSON.stringify(d.get(p.id)?.style) !== JSON.stringify(style)) return fail('update_unavailable');
      } else if (command === 'draw_text') {
        if (before.kind !== 'note' || before.locked || !string(p.text) || p.text.length > MAX_TEXT) return fail('invalid_note_text');
        d.update(p.id, { text: p.text });
        if (d.get(p.id)?.text !== p.text) return fail('update_unavailable');
      } else if (command === 'draw_lock' || command === 'draw_hide') {
        if (!bool(p.active)) return fail('invalid_active');
        d.update(p.id, command === 'draw_lock' ? { locked: p.active } : { hidden: p.active });
        if ((command === 'draw_lock' ? d.get(p.id)?.locked : d.get(p.id)?.hidden) !== p.active) return fail('update_unavailable');
      }
    }
  }
  return { drawings: drawingsOf(store, c) };
}
