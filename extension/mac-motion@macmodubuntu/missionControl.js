// Mission Control: windows fly from where they are into a spread, over an unchanged wallpaper.
// The strip at the top shows desktop names and grows into previews when the pointer reaches it.
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Graphene from 'gi://Graphene';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Background from 'resource:///org/gnome/shell/ui/background.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {GLASS, Overlay} from './overlay.js';
import {Spring, clamp01, lerp} from './spring.js';

const GAP = 44;
const DESKTOP_GAP = 60;
const STRIP = {small: 34, large: 158, thumb: 168, spacing: 26};

/** Fits windows into rows, keeping their rough left/right and top/bottom order. */
export function spread(rects, area) {
    let best = null;
    const byHeight = [...rects].sort((a, b) => (a.y + a.height / 2) - (b.y + b.height / 2));
    for (let count = 1; count <= Math.min(rects.length, 4); count++) {
        const perRow = Math.ceil(rects.length / count);
        const rows = [];
        for (let i = 0; i < byHeight.length; i += perRow) {
            rows.push(byHeight.slice(i, i + perRow)
                .sort((a, b) => (a.x + a.width / 2) - (b.x + b.width / 2)));
        }
        const widths = rows.map(r => r.reduce((sum, w) => sum + w.width, 0));
        const heights = rows.map(r => Math.max(...r.map(w => w.height)));
        const scale = Math.min(0.82,
            ...rows.map((r, i) => (area.width - GAP * (r.length - 1)) / widths[i]),
            (area.height - GAP * (rows.length - 1)) / heights.reduce((a, b) => a + b, 0));
        if (!best || scale > best.scale)
            best = {rows, widths, heights, scale};
    }
    const slots = new Map();
    if (!best)
        return slots;
    const {rows, widths, heights, scale} = best;
    let y = area.y + (area.height -
        heights.reduce((a, b) => a + b, 0) * scale - GAP * (rows.length - 1)) / 2;
    rows.forEach((row, i) => {
        let x = area.x + (area.width - widths[i] * scale - GAP * (row.length - 1)) / 2;
        for (const rect of row) {
            slots.set(rect, {x, y: y + (heights[i] - rect.height) * scale / 2, scale});
            x += rect.width * scale + GAP;
        }
        y += heights[i] * scale + GAP;
    });
    return slots;
}

function windowsOn(workspace, monitorIndex) {
    const list = workspace.list_windows().filter(w =>
        !w.minimized && !w.skip_taskbar && w.get_monitor() === monitorIndex &&
        w.get_compositor_private());
    return global.display.sort_windows_by_stacking(list);
}

function cloneWindow(metaWindow) {
    const frame = metaWindow.get_frame_rect();
    const buffer = metaWindow.get_buffer_rect();
    return new Clutter.Clone({
        source: metaWindow.get_compositor_private(),
        x: buffer.x - frame.x, y: buffer.y - frame.y,
    });
}

export class MissionControl extends Overlay {
    /** onType(text) is called with the first letter when someone starts typing. */
    constructor(onType) {
        super();
        this._onType = onType;
    }

    enable() {
        this._show = new Spring({response: 0.46, damping: 0.86, onUpdate: v => this._layoutShow(v)});
        this._slide = new Spring({response: 0.55, damping: 1, onUpdate: v => this._layoutSlide(v)});
        this._grow = new Spring({response: 0.36, damping: 0.88, onUpdate: v => this._layoutStrip(v)});
    }

    disable() {
        [this._show, this._slide, this._grow].forEach(s => s.stop());
        this._destroyLayer();
    }

    /** Super must close this again, so it counts as the overview and not as a menu. */
    _takeInput() {
        super._takeInput(Shell.ActionMode.OVERVIEW);
    }

    _destroyLayer() {
        global.workspace_manager.disconnectObject(this);
        delete Main.wm._shouldAnimate;
        super._destroyLayer();
    }

    open() {
        this.isOpen = true;
        if (this.actor) {
            this._takeInput();
            this._show.to(1);
            return;
        }
        this._createLayer(global.window_group);
        this.actor.set({clip_to_allocation: true, style: 'background-color: #000;'});

        this._desktops = [];
        const manager = global.workspace_manager;
        for (let i = 0; i < manager.n_workspaces; i++)
            this._desktops.push(this._createDesktop(manager.get_workspace_by_index(i), i));
        this._createStrip();

        this._active = manager.get_active_workspace_index();
        this._slide.set(this._active);
        this._grow.set(0);
        this._show.set(0);
        this._hovered = null;
        this._show.to(1, {onDone: () => this._hovered && this._highlight(this._hovered, true)});

        // This does its own slide between desktops, so GNOME's must not play underneath it.
        Main.wm._shouldAnimate = () => false;
        manager.connectObject('active-workspace-changed', () => {
            this._active = manager.get_active_workspace_index();
            this._slide.to(this._active);
        }, this);
        this.actor.connect('key-press-event', (_a, event) => {
            const text = event.get_key_unicode();
            const held = event.get_state() & (Clutter.ModifierType.CONTROL_MASK | Clutter.ModifierType.MOD1_MASK | Clutter.ModifierType.SUPER_MASK);
            if (held || !text || !GLib.unichar_isgraph(text))
                return Clutter.EVENT_PROPAGATE;
            this._onType(text);
            return Clutter.EVENT_STOP;
        });
    }

    close(metaWindow = null) {
        if (!this.isOpen)
            return;
        this.isOpen = false;
        this._releaseInput();
        const items = this._desktops[this._active]?.items ?? [];
        const chosen = items.find(i => i.metaWindow === metaWindow);
        if (chosen && metaWindow.get_compositor_private()) {        // it may have closed meanwhile
            chosen.holder.get_parent().set_child_above_sibling(chosen.holder, null);
            metaWindow.activate(global.get_current_time());
        }
        items.forEach(i => this._highlight(i, false));
        this._grow.to(0);
        this._show.to(0, {response: 0.4, damping: 1, onDone: () => this._destroyLayer()});
    }

    _createDesktop(workspace, index) {
        const {width, height, index: monitorIndex} = this._monitor;
        const layer = new St.Widget({width, height});
        // Its own copy of the wallpaper: GNOME's is not drawn where windows cover it.
        const wallpaper = new Clutter.Actor({width, height});
        const wallpaperManager = new Background.BackgroundManager({
            container: wallpaper, monitorIndex, controlPosition: false,
        });
        layer.connect('destroy', () => wallpaperManager.destroy());
        layer.add_child(wallpaper);
        this.actor.add_child(layer);

        const windows = windowsOn(workspace, monitorIndex);
        const rects = windows.map(w => {
            const r = w.get_frame_rect();
            return {x: r.x - this._monitor.x, y: r.y - this._monitor.y, width: r.width, height: r.height, window: w};
        });
        const top = Main.panel.height + STRIP.small + 36;
        const slots = spread(rects, {x: 70, y: top, width: width - 140, height: height - top - 190});

        const items = rects.map(rect => {
            const holder = new St.Widget({reactive: true, width: rect.width, height: rect.height});
            const ring = new St.Widget({style_class: 'mm-ring', opacity: 0});
            holder.add_child(ring);
            holder.add_child(cloneWindow(rect.window));
            layer.add_child(holder);
            const title = new St.Label({
                style_class: `mm-window-title ${GLASS}`, text: rect.window.title ?? '', visible: false,
            });
            layer.add_child(title);
            const item = {metaWindow: rect.window, holder, ring, title, rect, slot: slots.get(rect)};
            holder.connect('enter-event', () => {
                this._hovered = item;
                this._highlight(item, true);
            });
            holder.connect('leave-event', () => {
                this._hovered = null;
                if (this.isOpen)
                    this._highlight(item, false);
            });
            holder.connect('button-press-event', () => {
                this.close(rect.window);
                return Clutter.EVENT_STOP;
            });
            return item;
        });
        return {workspace, index, layer, items, wallpaper};
    }

    _highlight({ring, title, rect, slot, holder}, on) {
        // Windows sliding under a still pointer should not light up.
        if (on && this._show.running)
            return;
        // The ring lives inside the scaled window, so undo the scale to keep it 4px thick.
        const edge = 4 / slot.scale;
        ring.set({x: -edge, y: -edge, width: rect.width + edge * 2, height: rect.height + edge * 2});
        ring.style = `border-radius: ${14 / slot.scale}px;`;
        ring.ease({opacity: on ? 255 : 0, duration: 120});
        title.visible = on && this.isOpen;
        const [, natural] = title.get_preferred_width(-1);
        title.set_position(
            Math.round(holder.x + rect.width * slot.scale / 2 - natural / 2),
            Math.round(holder.y + rect.height * slot.scale + 12));
    }

    _createStrip() {
        const {width, height} = this._monitor;
        const strip = this._strip = new St.Widget({
            style_class: 'mm-strip', reactive: true, track_hover: true, width,
        });
        this.actor.add_child(strip);
        strip.connect('notify::hover', () => this.isOpen && this._grow.to(strip.hover ? 1 : 0));

        const scale = STRIP.thumb / width;
        this._thumbs = this._desktops.map(desktop => {
            const button = new St.Widget({reactive: true, width: STRIP.thumb, pivot_point: new Graphene.Point({x: 0.5, y: 0})});
            const frame = new St.Widget({
                style_class: 'mm-thumb', width: STRIP.thumb, height: Math.round(height * scale), clip_to_allocation: true,
            });
            const inner = new Clutter.Actor({scale_x: scale, scale_y: scale});
            inner.add_child(new Clutter.Clone({source: desktop.wallpaper}));
            for (const {metaWindow, rect} of desktop.items) {
                const holder = new Clutter.Actor({x: rect.x, y: rect.y});
                holder.add_child(cloneWindow(metaWindow));
                inner.add_child(holder);
            }
            frame.add_child(inner);
            const outline = new St.Widget({style_class: 'mm-thumb-outline', width: STRIP.thumb + 6, height: frame.height + 6, x: -3, y: -3});
            const label = new St.Label({style_class: 'mm-desktop-label', text: `Desktop ${desktop.index + 1}`});
            strip.add_child(button);
            [outline, frame].forEach(a => button.add_child(a));
            strip.add_child(label);
            button.connect('button-press-event', () => {
                this._goTo(desktop.index);
                return Clutter.EVENT_STOP;
            });
            return {button, outline, label, frame, index: desktop.index};
        });
    }

    _goTo(index) {
        if (index === this._active) {
            this.close();
            return;
        }
        this._desktops[index].workspace.activate(global.get_current_time());
    }

    _layoutShow(v) {
        for (const {items} of this._desktops) {
            for (const {holder, rect, slot} of items) {
                const s = lerp(1, slot.scale, v);
                holder.set_position(lerp(rect.x, slot.x, v), lerp(rect.y, slot.y, v));
                holder.set_scale(s, s);
            }
        }
        this._layoutStrip(this._grow.value);
    }

    _layoutSlide(v) {
        const step = this._monitor.width + DESKTOP_GAP;
        this._desktops.forEach(({layer, index}) => (layer.x = Math.round((index - v) * step)));
        this._thumbs.forEach(t => (t.outline.opacity = Math.round(255 * clamp01(1 - Math.abs(t.index - v)))));
    }

    _layoutStrip(v) {
        const top = Main.panel.height;
        const height = top + lerp(STRIP.small, STRIP.large, v);
        this._strip.height = height;
        this._strip.y = Math.round(-height * (1 - clamp01(this._show.value)));

        const total = this._thumbs.length;
        const labelStep = 110;
        const thumbStep = STRIP.thumb + STRIP.spacing;
        this._thumbs.forEach(({button, label, frame}, i) => {
            const offset = (i - (total - 1) / 2) * lerp(labelStep, thumbStep, v);
            const center = this._monitor.width / 2 + offset;
            button.set_position(center - STRIP.thumb / 2, top + 14);
            button.set_scale(lerp(0.35, 1, v), lerp(0.35, 1, v));
            button.opacity = Math.round(255 * clamp01(v * 1.4));
            button.reactive = v > 0.5;
            label.set_position(
                Math.round(center - label.get_preferred_width(-1)[1] / 2),
                Math.round(top + lerp(6, 14 + frame.height + 8, v)));
        });
        this._desktops.forEach(({layer}) => (layer.translation_y = v * 46 * clamp01(this._show.value)));
    }
}
