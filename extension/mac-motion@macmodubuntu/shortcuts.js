// The Mac keys GNOME has no action for. Closing, minimizing and screenshots are GNOME's own actions, so
// for those the installer only changes the keys.
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

export class Shortcuts {
    constructor(settings, genie) {
        this._settings = settings;
        this._genie = genie;
    }

    enable() {
        this._hidden = new Map();
        this._keys = {
            'quit-app': app => app.request_quit(),
            'hide-app': app => this._hide(app),
        };
        for (const [name, run] of Object.entries(this._keys)) {
            Main.wm.addKeybinding(name, this._settings, Meta.KeyBindingFlags.IGNORE_AUTOREPEAT, Shell.ActionMode.NORMAL, () => {
                const app = Shell.WindowTracker.get_default().focus_app;
                if (app)
                    run(app);
            });
        }
        global.display.connectObject('notify::focus-window', () => this._unhide(), this);
    }

    disable() {
        global.display.disconnectObject(this);
        Object.keys(this._keys).forEach(name => Main.wm.removeKeybinding(name));
        this._hidden = null;
    }

    /** Hides every window of an app at once; choosing the app brings all of them back. */
    _hide(app) {
        const windows = app.get_windows().filter(w => !w.minimized && w.can_minimize());
        this._hidden.set(app, windows);
        for (const w of windows) {
            this._genie.skip(w.get_compositor_private());
            w.minimize();
        }
    }

    _unhide() {
        const front = global.display.focus_window;
        const app = front && Shell.WindowTracker.get_default().get_window_app(front);
        const windows = this._hidden.get(app);
        if (!windows || front.minimized)
            return;
        this._hidden.delete(app);
        const alive = app.get_windows();
        for (const w of windows.filter(o => o !== front && alive.includes(o) && o.minimized)) {
            this._genie.skip(w.get_compositor_private());
            w.unminimize();
        }
        front.raise();
    }
}
