// Finder's window is glass. The theme paints Files see-through (tweaks/windows.css); this puts the glass
// behind it. Without this part, or in Power Saver, the same pane is a solid dark one, so names stay readable.
import Meta from 'gi://Meta';
import St from 'gi://St';
import {GLASS} from './overlay.js';

const APPS = ['org.gnome.Nautilus'];

export class WindowGlass {
    constructor() {
        this._panes = new Map();
        this.glass = false;
    }

    enable() {
        global.display.connectObject('window-created', (_d, metaWindow) => this._look(metaWindow), this);
        global.get_window_actors().forEach(actor => this._look(actor.meta_window));
    }

    disable() {
        global.display.disconnectObject(this);
        [...this._panes.keys()].forEach(w => this._drop(w));
    }

    /** Glass, or else solid. */
    setGlass(on) {
        this.glass = on;
        this._panes.forEach(pane => (pane.style_class = this._class));
    }

    get _class() {
        return `mm-window ${this.glass ? GLASS : 'mm-glass'}`;
    }

    _look(metaWindow) {
        if (this._panes.has(metaWindow))
            return;
        // A window gets its name a moment after it is made.
        metaWindow.connectObject('notify::wm-class', () => this._add(metaWindow),
            'unmanaging', () => this._drop(metaWindow), this);
        this._add(metaWindow);
    }

    _add(metaWindow) {
        const actor = metaWindow.get_compositor_private();
        if (!actor || this._panes.has(metaWindow) || !APPS.includes(metaWindow.wm_class) ||
            metaWindow.get_frame_type() === Meta.FrameType.LAST)
            return;
        const pane = new St.Widget({style_class: this._class});
        actor.insert_child_at_index(pane, 0);
        this._panes.set(metaWindow, pane);
        const place = () => {
            const frame = metaWindow.get_frame_rect(), buffer = metaWindow.get_buffer_rect();
            pane.set_position(frame.x - buffer.x, frame.y - buffer.y);
            pane.set_size(frame.width, frame.height);
            const full = metaWindow.is_fullscreen() || metaWindow.maximized_horizontally || metaWindow.maximized_vertically;
            pane[full ? 'add_style_class_name' : 'remove_style_class_name']('mm-window-full');
        };
        metaWindow.connectObject('size-changed', place, 'notify::fullscreen', place,
            'notify::maximized-horizontally', place, 'notify::maximized-vertically', place, this);
        place();
    }

    _drop(metaWindow) {
        metaWindow.disconnectObject(this);
        this._panes.get(metaWindow)?.destroy();
        this._panes.delete(metaWindow);
    }
}
