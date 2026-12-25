import type { Notify } from '../../notify/notify.ts';
import { offered } from '../../notify/notify.ts';
import { desktopPermission } from '../../notify/desktop.ts';
import type { ChannelId } from '../../notify/delivery.ts';
import type { DrawController } from '../../draw/controller.ts';
import { alertEnded } from '../../draw/alerts.ts';
import type { Toolbar } from '../../toolbar.ts';

export const NOTIFY_COMMANDS = ['get_notify', 'notify_set_enabled', 'notify_set_channel', 'notify_set_alerts',
  'notify_set_bell', 'notify_add_bell', 'notify_test', 'notify_open_panel'] as const;
export type NotifyCommand = typeof NOTIFY_COMMANDS[number];
export const isNotifyCommand = (value: unknown): value is NotifyCommand =>
  typeof value === 'string' && (NOTIFY_COMMANDS as readonly string[]).includes(value);

const IDS: readonly ChannelId[] = ['desktop', 'telegram', 'ntfy', 'discord'];
const isChannel = (value: unknown): value is ChannelId => IDS.includes(value as ChannelId);
const fail = (code: string) => ({ error: { code, message: code } });

/** Public state contains only flags. Credentials, destinations and message bodies stay in Notify's original panel. */
export class NotifyBridge {
  constructor(private readonly notify: Notify, private readonly draw: DrawController, private readonly toolbar: Toolbar,
    private readonly changed: () => void) {
    notify.subscribe(changed);
    const previous = draw.onDrawings;
    draw.onDrawings = () => { previous(); changed(); };
  }

  state(): Record<string, unknown> {
    const s = this.notify.settings, permission = desktopPermission(), holder = this.notify.sender.holder;
    const configured = { desktop: true, telegram: !!(s.telegram.token && s.telegram.chat),
      ntfy: !!s.ntfy.topic, discord: !!s.discord.url };
    const enabled = { desktop: s.desktop, telegram: s.telegram.on, ntfy: s.ntfy.on, discord: s.discord.on };
    const channels = IDS.map(id => {
      const available = offered(id) && (id !== 'desktop' || permission !== 'unsupported');
      const ready = available && configured[id] && (id !== 'desktop' || permission === 'granted');
      return { id, configured: configured[id], enabled: enabled[id], available, ready,
        effective: s.on && enabled[id] && ready && holder,
        permission: id === 'desktop' ? permission : 'not_required' };
    });
    return { available: true, enabled: s.on, active: this.notify.active,
      sender: holder ? 'this_tab' : this.notify.sender.waiting ? 'another_tab' : 'paused',
      channels, alerts: { ...s.send }, bells: this.draw.bells().map(({ coin, drawing }) => ({ coin, id: drawing.id,
        kind: drawing.kind, prices: drawing.points.map(point => point.p), once: !!drawing.alertOnce, locked: !!drawing.locked,
        hidden: !!drawing.hidden, ended: alertEnded(drawing, Date.now()) })) };
  }

  #answer(result?: Record<string, unknown>): Record<string, unknown> {
    this.changed();
    return { notify: this.state(), ...(result ? { notifyResult: result } : {}) };
  }

  async run(command: NotifyCommand, p: Record<string, unknown>): Promise<Record<string, unknown>> {
    if (command === 'get_notify') return { notify: this.state() };
    if (command === 'notify_open_panel') { this.toolbar.showNotifyPanel(); return this.#answer({ opened: true }); }
    if (command === 'notify_set_enabled') {
      if (typeof p.enabled !== 'boolean') return fail('invalid_enabled');
      if (!this.notify.set({ on: p.enabled })) return { ...fail('storage_unavailable'), notify: this.state() };
      return this.#answer();
    }
    if (command === 'notify_set_channel') {
      if (!isChannel(p.channel) || typeof p.enabled !== 'boolean') return fail('invalid_channel');
      const id = p.channel, s = this.notify.settings;
      if (p.enabled && !this.stateChannelReady(id)) return fail('channel_unavailable');
      const patch = id === 'desktop' ? { desktop: p.enabled } : { [id]: { ...s[id], on: p.enabled } };
      if (!this.notify.set(patch)) return { ...fail('storage_unavailable'), notify: this.state() };
      return this.#answer();
    }
    if (command === 'notify_set_alerts') {
      if ((p.category !== 'bells' && p.category !== 'scripts' && p.category !== 'panels') || typeof p.enabled !== 'boolean') return fail('invalid_alert_category');
      if (!this.notify.set({ send: { ...this.notify.settings.send, [p.category]: p.enabled } })) return { ...fail('storage_unavailable'), notify: this.state() };
      return this.#answer();
    }
    if (command === 'notify_set_bell') {
      if (typeof p.coin !== 'string' || typeof p.id !== 'string' || (p.mode !== 'once' && p.mode !== 'every' && p.mode !== 'off')) return fail('invalid_bell');
      const bell = this.draw.bells().find(x => x.coin === p.coin && x.drawing.id === p.id);
      if (!bell) return fail('unknown_bell');
      if (bell.drawing.locked) return fail('bell_locked');
      this.draw.setBell(p.coin, p.id, p.mode === 'off' ? { alert: false } : { alertOnce: p.mode === 'once' });
      const now = this.draw.bells().find(x => x.coin === p.coin && x.drawing.id === p.id);
      if (p.mode === 'off' ? !!now : !now || !!now.drawing.alertOnce !== (p.mode === 'once')) return { ...fail('bell_not_confirmed'), notify: this.state() };
      return this.#answer();
    }
    if (command === 'notify_add_bell') {
      if (typeof p.price !== 'number' || !Number.isFinite(p.price) || p.price <= 0) return fail('invalid_price');
      const before = new Set(this.draw.bells().map(x => x.drawing.id));
      if (!this.draw.addAlertLevel(p.price)) return { ...fail('bell_unavailable'), notify: this.state() };
      const bell = this.draw.bells().find(x => !before.has(x.drawing.id));
      return bell ? this.#answer({ bell: { coin: bell.coin, id: bell.drawing.id }, created: true }) :
        { ...fail('bell_not_confirmed'), notify: this.state() };
    }
    if (command === 'notify_test') {
      if (!isChannel(p.channel) || p.confirm !== true) return fail('explicit_test_required');
      if (!this.stateChannelReady(p.channel)) return fail('channel_unavailable');
      try {
        const outcome = await this.notify.test(p.channel);
        return this.#answer({ channel: p.channel, sendConfirmed: outcome.ok,
          ...(outcome.ok ? {} : { problem: outcome.problem }) });
      } catch { return { ...fail('send_failed'), notify: this.state() }; }
    }
    return fail('unknown_command');
  }

  private stateChannelReady(id: ChannelId): boolean {
    const s = this.notify.settings;
    return offered(id) && (id === 'desktop' ? desktopPermission() === 'granted' :
      id === 'telegram' ? !!(s.telegram.token && s.telegram.chat) : id === 'ntfy' ? !!s.ntfy.topic : !!s.discord.url);
  }
}
