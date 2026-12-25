// Mission Control: on every display, windows fly from where they are into a spread over an unchanged
// wallpaper. The strip at the top shows desktop names and grows into previews when the pointer reaches
// it; a window can be dropped on a preview or on another display. Minimized windows take part too: they
// come out of their icon in the dock and go back into it. With an app given, only that app's windows are
// spread out, also those on other desktops (App Exposé).
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Graphene from 'gi://Graphene';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Background from 'resource:///org/gnome/shell/ui/background.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {GLASS, Overlay} from './overlay.js';
import {Snapshot} from './snapshot.js';
import {Spring, clamp01, lerp, smooth} from './spring.js';

const GAP = 44;
const DESKTOP_GAP = 60;
const DRAG_START = 8;              // px the pointer moves before a press becomes a drag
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

const shown = w => !w.skip_taskbar && w.get_compositor_private();

function cloneWindow(metaWindow) {
    const frame = metaWindow.get_frame_rect();
    const buffer = metaWindow.get_buffer_rect();
    return new Clutter.Clone({
        source: metaWindow.get_compositor_private(),
        x: buffer.x - frame.x, y: buffer.y - frame.y,
    });
}

/** Where a window is right now, between the place it left and the slot it is going to. */
const placeOf = ({from, slot}, t) => ({
    x: lerp(from.x, slot.x, t), y: lerp(from.y, slot.y, t), scale: lerp(from.scale, slot.scale, t),
});

/** Where a window is while Mission Control is closed: in its frame or, minimized, in its dock icon. */
const homeOf = ({metaWindow, rect, icon}) => (metaWindow.minimized && icon ? icon : {x: rect.x, y: rect.y, scale: 1});

/** One display: its desktops side by side, and the strip with their names. */
class Display {
    constructor(owner, monitor) {
        this.owner = owner;
        this.monitor = monitor;
        this.bar = monitor.index === Main.layoutManager.primaryIndex ? Main.panel.height : 0;
        this.desktops = [];
        this.thumbs = [];
        const {x, y, width, height} = monitor;
        this.view = new St.Widget({x, y, width, height, clip_to_allocation: true});
        owner.actor.add_child(this.view);
        // Its own copy of the wallpaper, out of sight, for the desktops to show: GNOME's is not drawn
        // where windows cover it.
        this._wallpaper = new Clutter.Actor({x: -2 * width, width, height});
        const manager = new Background.BackgroundManager({
            container: this._wallpaper, monitorIndex: monitor.index, controlPosition: false,
        });
        this._wallpaper.connect('destroy', () => manager.destroy());
        const extra = owner.onDesktop?.(monitor);           // the widgets
        if (extra) {
            this._wallpaper.add_child(extra);
            const picture = new Snapshot(monitor);
            this._wallpaper.add_effect(picture);
            ['loaded', 'changed'].forEach(signal => manager.connect(signal, () => picture.refresh()));
        }
        this.view.add_child(this._wallpaper);
        this._grow = new Spring({response: 0.36, damping: 0.88, onUpdate: () => this.layoutStrip()});
        this.view.connect('destroy', () => this._grow.stop());
    }

    get active() {
        return this.desktops.length > 1 ? this.owner.active : 0;
    }

    /** Brings desktops, windows and strip in line with the real ones; things that moved glide over. */
    sync() {
        const wanted = this.owner.desktopsOf(this.monitor);
        const old = this.desktops;
        this.desktops = wanted.map(({workspace, windows, others}) => {
            const desktop = old.find(d => d.workspace === workspace) ?? this._createDesktop(workspace);
            this._sync(desktop, windows, others);
            return desktop;
        });
        old.filter(d => !this.desktops.includes(d)).forEach(d => d.layer.destroy());
        this._createStrip();
        this.layoutSlide();
        this.layoutShow();
    }

    _createDesktop(workspace) {
        const {width, height} = this.monitor;
        const layer = new St.Widget({width, height});
        layer.add_child(new Clutter.Clone({source: this._wallpaper}));
        // The windows make room for the previews; the wallpaper stays where it is.
        const windows = new Clutter.Actor({width, height});
        layer.add_child(windows);
        this.view.add_child(layer);
        return {workspace, layer, windows, items: []};
    }

    _sync(desktop, windows, others) {
        const {monitor, owner} = this;
        const old = desktop.items;
        const rectOf = w => {
            const {x, y, width, height} = w.get_frame_rect();
            return {x: x - monitor.x, y: y - monitor.y, width, height};
        };
        const iconOf = (w, {width, height}) => {
            const [known, icon] = w.get_icon_geometry();
            const scale = icon.width / Math.max(width, height);
            return known ? {
                x: icon.x - monitor.x + (icon.width - width * scale) / 2,
                y: icon.y - monitor.y + (icon.height - height * scale) / 2, scale,
            } : null;
        };
        const rects = windows.map(rectOf);
        const top = this.bar + (owner.app ? 0 : STRIP.small) + 36;
        const slots = spread(rects, {
            x: 70, y: top, width: monitor.width - 140, height: monitor.height - top - (this.bar ? 190 : 90),
        });
        const items = windows.map((metaWindow, i) => {
            const item = old.find(o => o.metaWindow === metaWindow && !o.still);
            const rect = rects[i], slot = slots.get(rect);
            const from = owner.takeDropped(metaWindow, monitor) ?? (item ? placeOf(item, owner.settled) : slot);
            return Object.assign(item ?? this._createItem(desktop, metaWindow), {rect, slot, from, icon: iconOf(metaWindow, rect)});
        });
        // Windows of other apps stay where they are and fade.
        const still = others.map(metaWindow => old.find(o => o.metaWindow === metaWindow && o.still) ??
            {...this._createItem(desktop, metaWindow, true), rect: rectOf(metaWindow), still: true});
        desktop.items = global.display.sort_windows_by_stacking([...others, ...windows])
            .map(w => [...still, ...items].find(i => i.metaWindow === w));
        old.filter(o => !desktop.items.includes(o)).forEach(o => {
            o.holder.destroy();
            o.title?.destroy();
        });
        desktop.items.forEach(({holder, rect}) => {
            holder.set_size(rect.width, rect.height);
            desktop.windows.set_child_above_sibling(holder, null);
        });
        items.forEach(({title}) => desktop.windows.set_child_above_sibling(title, null));
    }

    _createItem(desktop, metaWindow, still = false) {
        const {owner} = this;
        const holder = new St.Widget({reactive: !still});
        const item = {metaWindow, holder, display: this};
        if (still) {
            holder.add_child(cloneWindow(metaWindow));
            desktop.windows.add_child(holder);
            return item;
        }
        item.ring = new St.Widget({style_class: 'mm-ring', opacity: 0});
        holder.add_child(item.ring);
        holder.add_child(cloneWindow(metaWindow));
        desktop.windows.add_child(holder);
        item.title = new St.Label({style_class: `mm-window-title ${GLASS}`, text: metaWindow.title ?? '', visible: false});
        desktop.windows.add_child(item.title);
        // One app's windows can come from another desktop. They have no place on this one, so they fade in.
        item.elsewhere = !!owner.app &&
            !metaWindow.located_on_workspace(global.workspace_manager.get_active_workspace());
        holder.connect('enter-event', () => owner.hover(item));
        holder.connect('leave-event', () => owner.hover(null, item));
        holder.connect('button-press-event', (_a, event) => owner.press(item, event));
        holder.connect('motion-event', (_a, event) => owner.drag(event));
        holder.connect('button-release-event', (_a, event) => owner.release(event));
        return item;
    }

    // --- the strip -------------------------------------------------------------------------------

    /** Opens the previews, or closes them down to names. */
    grow(on) {
        if (this.strip && this._grow.target !== Number(on))
            this._grow.to(Number(on));
    }

    _createStrip() {
        this.strip?.destroy();
        this.strip = null;
        this.thumbs = [];
        if (this.owner.app || this.desktops.length < 2)
            return;
        const {width, height} = this.monitor;
        const strip = this.strip = new St.Widget({style_class: 'mm-strip', reactive: true, track_hover: true, width});
        this.view.add_child(strip);
        strip.connect('notify::hover', () => this.owner.isOpen && this.grow(strip.hover));

        const scale = STRIP.thumb / width;
        this.thumbs = this.desktops.map(({workspace, items}, index) => {
            const button = new St.Widget({reactive: true, width: STRIP.thumb, pivot_point: new Graphene.Point({x: 0.5, y: 0})});
            const frame = new St.Widget({
                style_class: 'mm-thumb', width: STRIP.thumb, height: Math.round(height * scale), clip_to_allocation: true,
            });
            const inner = new Clutter.Actor({scale_x: scale, scale_y: scale});
            inner.add_child(new Clutter.Clone({source: this._wallpaper}));
            for (const {metaWindow, rect} of items.filter(i => !i.metaWindow.minimized)) {
                const holder = new Clutter.Actor({x: rect.x, y: rect.y});
                holder.add_child(cloneWindow(metaWindow));
                inner.add_child(holder);
            }
            frame.add_child(inner);
            const outline = new St.Widget({style_class: 'mm-thumb-outline', width: STRIP.thumb + 6, height: frame.height + 6, x: -3, y: -3});
            const label = new St.Label({style_class: 'mm-desktop-label', text: `Desktop ${index + 1}`});
            strip.add_child(button);
            [outline, frame].forEach(a => button.add_child(a));
            strip.add_child(label);
            button.connect('button-press-event', () => {
                this.owner.goTo(index);
                return Clutter.EVENT_STOP;
            });
            return {button, outline, label, frame, workspace};
        });
    }

    /** The desktop preview under a point of this display, or -1. */
    thumbAt(x, y) {
        if (!this.strip || y > this.strip.height)
            return -1;
        return this.thumbs.findIndex(({button}) => Math.abs(button.x + STRIP.thumb / 2 - x) < (STRIP.thumb + STRIP.spacing) / 2);
    }

    // --- placing ---------------------------------------------------------------------------------

    layoutShow() {
        const v = this.owner.shownPart, t = this.owner.settled;
        for (const {items} of this.desktops) {
            for (const item of items) {
                const {metaWindow, holder, rect, elsewhere} = item;
                if (item.still) {
                    holder.set_position(rect.x, rect.y);
                    holder.opacity = Math.round(255 * clamp01(1 - v));
                    continue;
                }
                const home = homeOf(item), place = placeOf(item, t);
                const s = lerp(home.scale, place.scale, v);
                holder.set_position(lerp(home.x, place.x, v), lerp(home.y, place.y, v));
                holder.set_scale(s, s);
                if (!this.owner.isDragged(item))
                    holder.opacity = Math.round(255 * (elsewhere ? clamp01(v) : metaWindow.minimized ? clamp01(v * 3) : 1));
            }
        }
        this.layoutStrip();
    }

    layoutSlide() {
        const v = this.desktops.length > 1 ? this.owner.slide : 0;
        const step = this.monitor.width + DESKTOP_GAP;
        this.desktops.forEach(({layer}, i) => (layer.x = Math.round((i - v) * step)));
        this.thumbs.forEach((t, i) => (t.outline.opacity = Math.round(255 * clamp01(1 - Math.abs(i - v)))));
    }

    layoutStrip() {
        if (!this.strip)
            return;
        const v = this._grow.value, part = clamp01(this.owner.shownPart);
        const height = this.bar + lerp(STRIP.small, STRIP.large, v);
        this.strip.height = height;
        this.strip.y = Math.round(-height * (1 - part));

        const total = this.thumbs.length;
        const thumbStep = STRIP.thumb + STRIP.spacing;
        const size = lerp(0.35, 1, v);
        this.thumbs.forEach(({button, label, frame}, i) => {
            const offset = (i - (total - 1) / 2) * lerp(110, thumbStep, v);
            const center = this.monitor.width / 2 + offset;
            button.set_position(center - STRIP.thumb / 2, this.bar + 14);
            button.set_scale(size, size);
            button.opacity = Math.round(255 * clamp01((v - 0.2) * 1.6));
            button.reactive = v > 0.5;
            label.set_position(
                Math.round(center - label.get_preferred_width(-1)[1] / 2),
                // The name is out of the way before the preview shows.
                Math.round(this.bar + lerp(6, 14 + frame.height * size + 8, smooth(v * 2))));
        });
        this.desktops.forEach(({windows}) => (windows.translation_y = v * 46 * part));
    }
}

export class MissionControl extends Overlay {
    /** onType(text) is called with the first letter when someone starts typing. */
    constructor(onType) {
        super();
        this._onType = onType;
        this.displays = [];
        this.app = null;
        this.onDesktop = null;
    }

    enable() {
        const each = name => () => this.displays.forEach(d => d[name]());
        this._show = new Spring({response: 0.46, damping: 0.86, onUpdate: v => {
            if (this._fade)
                this.actor.opacity = Math.round(255 * clamp01(v * 2.5));
            each('layoutShow')();
        }});
        this._slide = new Spring({response: 0.55, damping: 1, onUpdate: each('layoutSlide')});
        this._shuffle = new Spring({value: 1, response: 0.42, damping: 0.86, onUpdate: each('layoutShow')});
        Main.layoutManager.connectObject('monitors-changed', () => this._destroyLayer(), this);
    }

    disable() {
        Main.layoutManager.disconnectObject(this);
        [this._show, this._slide, this._shuffle].forEach(s => s.stop());
        this._destroyLayer();
    }

    /** How far the windows are spread out: 0 is the plain desktop, 1 is Mission Control. */
    get shownPart() {
        return this._show.value;
    }

    get settled() {
        return this._shuffle.value;
    }

    get slide() {
        return this._slide.value;
    }

    /** The whole stage keeps working, so the bar, the dock and swipes do too. */
    _takeInput() {
        super._takeInput(Shell.ActionMode.OVERVIEW, global.stage);
        global.stage.set_key_focus(this.actor);
    }

    _destroyLayer() {
        this._show?.stop();
        this._slide?.stop();
        this._shuffle?.stop();
        if (this._refreshId)
            GLib.source_remove(this._refreshId);
        this._refreshId = 0;
        this._watch(false);
        delete Main.wm._shouldAnimate;
        // GNOME turns its sideways swipe off while desktops change, and it stays off when a change is cut
        // short in here. GNOME's own overview turns it back on as it closes; so does this.
        Main.wm._workspaceAnimation._swipeTracker.enabled = true;
        this._hovered = null;          // the window under the pointer reports that it left, when it is already gone
        super._destroyLayer();
        this.displays = [];
        this.app = this._pressed = this._dropped = null;
        this._fade = false;
    }

    /** app: spread out only this app's windows. follow: stay at the start, for a swipe to drive. */
    open({app = null, follow = false} = {}) {
        if (this.actor && this.app !== app)
            this._destroyLayer();
        this.isOpen = true;
        if (!this.actor)
            this._build(app);
        else
            this._takeInput();
        this._fade = false;
        this.actor.opacity = 255;
        if (!follow)
            this._settle();
    }

    _settle(velocity) {
        this._show.to(1, {velocity, onDone: () => this._hovered && this._highlight(this._hovered, true)});
    }

    /** For a swipe: v is how far it is, then end() lets go at that speed. */
    follow(v) {
        this._show.set(v);
    }

    end(open, velocity) {
        if (open)
            this._settle(velocity);
        else
            this.close(null, velocity);
    }

    _build(app) {
        this.app = app;
        this._createLayer(global.window_group, {x: 0, y: 0, width: global.screen_width, height: global.screen_height});
        this.actor.style = 'background-color: #000;';
        const manager = global.workspace_manager;
        this.active = manager.get_active_workspace_index();
        this.displays = Main.layoutManager.monitors.map(monitor => new Display(this, monitor));
        this._shuffle.set(1);
        this._show.set(0);
        this._slide.set(this.active);
        this.displays.forEach(d => d.sync());
        this._watch(true);

        // This does its own slide between desktops, so GNOME's must not play underneath it.
        Main.wm._shouldAnimate = () => false;
        this.actor.connect('key-press-event', (_a, event) => {
            const key = event.get_key_symbol();
            const step = {[Clutter.KEY_Left]: -1, [Clutter.KEY_Right]: 1}[key];
            if (step) {
                if (manager.get_workspace_by_index(this.active + step))
                    this.goTo(this.active + step);
                return Clutter.EVENT_STOP;
            }
            const text = event.get_key_unicode();
            const held = event.get_state() & (Clutter.ModifierType.CONTROL_MASK | Clutter.ModifierType.MOD1_MASK | Clutter.ModifierType.SUPER_MASK);
            if (held || !text || !GLib.unichar_isgraph(text))
                return Clutter.EVENT_PROPAGATE;
            this._onType(text);
            return Clutter.EVENT_STOP;
        });
    }

    close(metaWindow = null, velocity = undefined) {
        if (!this.isOpen)
            return;
        this.isOpen = false;
        this._endDrag();
        this._releaseInput();
        const items = this.displays.flatMap(d => d.desktops[d.active]?.items ?? []).filter(i => !i.still);
        const chosen = items.find(i => i.metaWindow === metaWindow);
        if (chosen && metaWindow.get_compositor_private()) {        // it may have closed meanwhile
            chosen.holder.get_parent().set_child_above_sibling(chosen.holder, null);
            this._fade = this.app && (chosen.elsewhere || metaWindow.minimized);    // the desktop below looks different now
            chosen.elsewhere = false;
            Main.activateWindow(metaWindow);
        }
        items.forEach(i => this._highlight(i, false));
        this.displays.forEach(d => d.grow(false));
        this._show.to(0, {response: 0.4, damping: 1, velocity, onDone: () => this._destroyLayer()});
    }

    // --- what to show ------------------------------------------------------------------------------

    /** The desktops of a display: [{workspace, windows, others}]. */
    desktopsOf({index}) {
        const manager = global.workspace_manager;
        const here = manager.get_active_workspace();
        const on = (list, i = index) => list.filter(w => shown(w) && w.get_monitor() === i);
        if (this.app) {
            const windows = on(this.app.get_windows());
            const others = on(here.list_windows()).filter(w => !w.minimized && !windows.includes(w));
            return [{workspace: null, windows, others}];
        }
        const single = Meta.prefs_get_workspaces_only_on_primary() && index !== Main.layoutManager.primaryIndex;
        const spaces = single ? [here] : [...Array(manager.n_workspaces).keys()].map(i => manager.get_workspace_by_index(i));
        return spaces.map(workspace => ({
            workspace: single ? null : workspace, others: [],
            windows: on(workspace.list_windows()),
        }));
    }

    _watch(on) {
        const manager = global.workspace_manager;
        manager.disconnectObject(this);
        global.display.disconnectObject(this);
        this._spaces?.forEach(w => w.disconnectObject(this));
        this._spaces = [];
        if (!on)
            return;
        const refresh = () => this.refresh();
        this._spaces = [...Array(manager.n_workspaces).keys()].map(i => manager.get_workspace_by_index(i));
        this._spaces.forEach(w => w.connectObject('window-added', refresh, 'window-removed', refresh, this));
        global.display.connectObject('window-entered-monitor', refresh, this);
        manager.connectObject(
            'active-workspace-changed', () => {
                this.active = manager.get_active_workspace_index();
                this._slide.to(this.active, {velocity: this._slideSpeed});
                this._slideSpeed = undefined;
            },
            'workspace-added', refresh, 'workspace-removed', refresh, this);
    }

    /** Windows opened, closed or moved: everything glides to its new slot. */
    refresh(wait = 60) {
        if (this._refreshId || !this.isOpen)
            return;
        this._refreshId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, wait, () => {
            this._refreshId = 0;
            if (this.isOpen && this.actor) {
                this._watch(true);
                this.active = global.workspace_manager.get_active_workspace_index();
                this.displays.forEach(d => d.sync());
                this._dropped = null;
                this._shuffle.value = 0;
                this._shuffle.to(1);
                if (!this._slide.running)
                    this._slide.set(this.active);
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    // --- pointing, choosing and dragging -------------------------------------------------------------

    goTo(index) {
        if (index === this.active)
            this.close();
        else
            global.workspace_manager.get_workspace_by_index(index)?.activate(global.get_current_time());
    }

    /** A sideways swipe between desktops: v is a place between two of them. */
    slideTo(v) {
        this._slide.set(v);
    }

    endSlide(index, velocity) {
        if (index === this.active) {
            this._slide.to(index, {velocity});
            return;
        }
        this._slideSpeed = velocity;
        this.goTo(index);
    }

    hover(item, left = null) {
        if (!item && this._hovered !== left)
            return;
        if (this._hovered && this._hovered !== item && this.isOpen)
            this._highlight(this._hovered, false);
        this._hovered = item;
        if (item)
            this._highlight(item, true);
    }

    _highlight({ring, title, rect, slot, holder}, on) {
        // Windows sliding under a still pointer should not light up.
        if (on && (this._show.running || this._show.value < 1 || this._pressed?.copy))
            return;
        // The ring lives inside the scaled window, so undo the scale to keep it 4px thick.
        const edge = 4 / slot.scale;
        ring.set({x: -edge, y: -edge, width: rect.width + edge * 2, height: rect.height + edge * 2});
        ring.style = `border-radius: ${26 + edge}px;`;
        ring.ease({opacity: on ? 255 : 0, duration: 120});
        title.visible = on && this.isOpen;
        const [, natural] = title.get_preferred_width(-1);
        title.set_position(
            Math.round(holder.x + rect.width * slot.scale / 2 - natural / 2),
            Math.round(holder.y + rect.height * slot.scale + 12));
    }

    press(item, event) {
        if (event.get_button() === Clutter.BUTTON_PRIMARY && this.isOpen) {
            const [x, y] = event.get_coords();
            const [left, top] = item.holder.get_transformed_position();
            this._pressed = {item, x, y, dx: x - left, dy: y - top, copy: null};
        }
        return Clutter.EVENT_STOP;
    }

    drag(event) {
        const pressed = this._pressed;
        if (!pressed)
            return Clutter.EVENT_PROPAGATE;
        const [x, y] = event.get_coords();
        const {item, dx, dy} = pressed;
        if (!pressed.copy) {
            if (this.app || Math.hypot(x - pressed.x, y - pressed.y) < DRAG_START)
                return Clutter.EVENT_STOP;
            this.hover(null, item);
            // A copy above everything, so it can leave its display; the window itself stays put, unseen.
            pressed.copy = new Clutter.Actor();
            pressed.copy.add_child(cloneWindow(item.metaWindow));
            this.actor.add_child(pressed.copy);
            item.holder.opacity = 0;
            pressed.size = new Spring({value: item.slot.scale, response: 0.3, damping: 0.9, onUpdate: s => {
                pressed.copy.set_scale(s, s);
                pressed.copy.set_position(pressed.x - dx * s / item.slot.scale, pressed.y - dy * s / item.slot.scale);
            }});
        }
        Object.assign(pressed, {x, y});
        const over = this._displayAt(x, y);
        for (const d of this.displays)
            d.grow(d === over && y - d.monitor.y < (d.strip?.height ?? 0));
        const small = over?.strip && y - over.monitor.y < over.bar + STRIP.large;
        // Over the strip it is half as large again as it will be in the preview.
        const size = small ? Math.min(item.slot.scale, 1.5 * STRIP.thumb / over.monitor.width) : item.slot.scale;
        if (size !== pressed.size.target)
            pressed.size.to(size);
        pressed.size.onUpdate(pressed.size.value);
        return Clutter.EVENT_STOP;
    }

    release(event) {
        const pressed = this._pressed;
        if (!pressed)
            return Clutter.EVENT_PROPAGATE;
        const {metaWindow} = pressed.item;
        if (!pressed.copy) {
            this._pressed = null;
            this.close(metaWindow);
            return Clutter.EVENT_STOP;
        }
        const [x, y] = event.get_coords();
        const target = this._displayAt(x, y) ?? pressed.item.display;
        const thumb = target.thumbAt(x - target.monitor.x, y - target.monitor.y);
        this._dropped = {metaWindow, x: pressed.copy.x, y: pressed.copy.y, scale: pressed.size.value};
        this._endDrag();
        const {index} = target.monitor;
        const moves = index !== metaWindow.get_monitor();
        if (thumb >= 0 && moves)
            Main.moveWindowToMonitorAndWorkspace(metaWindow, index, thumb);
        else if (thumb >= 0)
            metaWindow.change_workspace_by_index(thumb, false);
        else if (moves)
            metaWindow.move_to_monitor(index);
        this.refresh(moves ? 120 : 0);
        return Clutter.EVENT_STOP;
    }

    _endDrag() {
        const {copy, size, item} = this._pressed ?? {};
        this._pressed = null;
        size?.stop();
        copy?.destroy();
        if (copy)
            item.holder.opacity = 255;
        this.displays.forEach(d => d.grow(false));
    }

    _displayAt(x, y) {
        return this.displays.find(({monitor: m}) => x >= m.x && x < m.x + m.width && y >= m.y && y < m.y + m.height);
    }

    /** Whether this window follows the pointer as a copy, so that its own place stays empty. */
    isDragged(item) {
        return !!this._pressed?.copy && this._pressed.item === item;
    }

    /** Where a dragged window was let go, seen from a display. */
    takeDropped(metaWindow, monitor) {
        const d = this._dropped;
        return d?.metaWindow === metaWindow ? {x: d.x - monitor.x, y: d.y - monitor.y, scale: d.scale} : null;
    }
}
