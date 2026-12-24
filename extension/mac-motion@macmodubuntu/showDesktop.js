// Show Desktop: windows slide off the nearest edge of their display, and the desktop underneath can be
// used. They come back with the same gesture or key, or when a window is chosen in any other way.
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Spring} from './spring.js';

const STAYS = [Meta.WindowType.DESKTOP, Meta.WindowType.DOCK];

/** The shortest way off the screen that doesn't lead onto another display: [dx, dy]. */
function wayOut(rect, monitor, monitors) {
    const free = (x, y) => !monitors.some(m => m !== monitor && x >= m.x && x < m.x + m.width && y >= m.y && y < m.y + m.height);
    const middle = [monitor.x + monitor.width / 2, monitor.y + monitor.height / 2];
    const ways = [
        [monitor.x - rect.x - rect.width, 0, free(monitor.x - 1, middle[1])],
        [monitor.x + monitor.width - rect.x, 0, free(monitor.x + monitor.width, middle[1])],
        [0, monitor.y + monitor.height - rect.y, free(middle[0], monitor.y + monitor.height)],
        [0, monitor.y - rect.y - rect.height, true],
    ].filter(([, , open]) => open);
    return ways.reduce((a, b) => (Math.abs(a[0] + a[1]) <= Math.abs(b[0] + b[1]) ? a : b));
}

export class ShowDesktop {
    constructor() {
        this.isOpen = false;
        this._moved = [];
    }

    enable() {
        this._spring = new Spring({onUpdate: v => this._place(v)});
        Main.wm.setCustomKeybindingHandler('show-desktop', Shell.ActionMode.NORMAL, () => this.toggle());
    }

    disable() {
        Meta.keybindings_set_custom_handler('show-desktop', null);
        this._spring.stop();
        this._finish();
    }

    toggle() {
        if (this.isOpen)
            this.close();
        else
            this.open();
    }

    open() {
        const space = global.workspace_manager.get_active_workspace();
        const {monitors} = Main.layoutManager;
        this._finish();
        this._moved = global.get_window_actors().filter(actor => {
            const w = actor.meta_window;
            return actor.visible && !STAYS.includes(w.window_type) && !w.is_override_redirect() && w.located_on_workspace(space);
        }).map(actor => {
            const w = actor.meta_window;
            const [dx, dy] = wayOut(w.get_buffer_rect(), monitors[w.get_monitor()], monitors);
            actor.connectObject('destroy', () => (this._moved = this._moved.filter(m => m.actor !== actor)), this);
            return {actor, dx, dy};
        });
        if (!this._moved.length)
            return;
        this.isOpen = true;
        this._spring.set(0);
        this._spring.to(1, {response: 0.5, damping: 0.95, onDone: () => this._moved.forEach(({actor}) => actor.hide())});
        const back = () => this.close();
        global.display.connectObject('window-created', (_d, w) => !STAYS.includes(w.window_type) && back(),
            'notify::focus-window', () => {
                const w = global.display.focus_window;
                if (w && !STAYS.includes(w.window_type))
                    back();
            }, this);
        global.workspace_manager.connectObject('active-workspace-changed', back, this);
        Main.layoutManager.connectObject('monitors-changed', () => this._finish(), this);
    }

    close() {
        if (!this.isOpen)
            return;
        this.isOpen = false;
        this._forget();
        this._moved.forEach(({actor}) => actor.show());
        this._spring.to(0, {response: 0.46, damping: 0.86, onDone: () => this._finish()});
    }

    _place(v) {
        for (const {actor, dx, dy} of this._moved)
            actor.set({translation_x: dx * v, translation_y: dy * v});
    }

    _forget() {
        [global.display, global.workspace_manager, Main.layoutManager].forEach(o => o.disconnectObject(this));
    }

    _finish() {
        this._forget();
        this.isOpen = false;
        for (const {actor} of this._moved) {
            actor.disconnectObject(this);
            actor.set({translation_x: 0, translation_y: 0});
            if (actor.meta_window?.showing_on_its_workspace())
                actor.show();
        }
        this._moved = [];
    }
}
