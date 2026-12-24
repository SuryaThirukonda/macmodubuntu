// Dock: an app's icon hops while the app opens. The rest is the Ubuntu Dock as it comes, so badges,
// dragging, menus and hiding all keep working.
import Clutter from 'gi://Clutter';
import Shell from 'gi://Shell';
import {AppIcon} from 'resource:///org/gnome/shell/ui/appDisplay.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Tween} from './spring.js';

const HOP_SECONDS = 0.6;
const HOP_HEIGHT = 0.7;          // of the icon's own height
const MOST_HOPS = 12;

export class Dock {
    enable() {
        this._hops = new Map();
        const apps = Shell.AppSystem.get_default();
        this._running = new Set(apps.get_running());
        apps.connectObject('app-state-changed', (_s, app) => {
            if (app.state !== Shell.AppState.STOPPED && !this._running.has(app))
                this._hop(app);
            this._running = new Set(apps.get_running());
        }, this);
        // GNOME blows the clicked icon up and fades it out. The hop takes the place of that.
        this._animateLaunch = AppIcon.prototype.animateLaunch;
        AppIcon.prototype.animateLaunch = () => {};
    }

    disable() {
        AppIcon.prototype.animateLaunch = this._animateLaunch;
        Shell.AppSystem.get_default().disconnectObject(this);
        [...this._hops.values()].forEach(hop => hop.end());
    }

    /** The dock on the main screen, or null while there is none. */
    get actor() {
        const docks = Main.layoutManager._trackedActors
            .map(entry => entry.actor).filter(a => a?._box && a.dash?._box && a.mapped);
        return docks.find(d => d._monitorIndex === Main.layoutManager.primaryIndex) ?? docks[0] ?? null;
    }

    /** Middle of the app launcher button, so the Apps panel can grow from it. */
    get launcherX() {
        const button = this.actor?.dash._showAppsIcon;
        return button?.mapped ? button.get_transformed_position()[0] + button.width / 2 : null;
    }

    _iconOf(app) {
        const item = this.actor?.dash._box.get_children().find(i => i.child?.app === app);
        const icon = item?.child.icon?.icon;
        if (!icon?.mapped)
            return null;
        const {y, height} = Main.layoutManager.primaryMonitor;
        const [, top] = icon.get_transformed_position();
        return top + icon.height <= y + height ? icon : null;       // not while the dock is tucked away
    }

    /** One hop, then another for as long as the app is still opening. */
    _hop(app, count = 1) {
        if (this._hops.has(app))
            return;
        const icon = this._iconOf(app);
        // A copy does the hopping: the dock cuts off anything that leaves its glass.
        const copy = icon && new Clutter.Clone({source: icon});
        if (copy) {
            Main.uiGroup.insert_child_above(copy, this.actor);
            icon.opacity = 0;
        }
        let there = Boolean(icon);
        icon?.connectObject('destroy', () => (there = false), copy);
        const end = () => {
            tween.stop();
            this._hops.delete(app);
            if (there)
                icon.opacity = 255;
            copy?.destroy();
        };
        const tween = new Tween(HOP_SECONDS, t => {
            if (!there)
                return;
            const [x, y] = icon.get_transformed_position();
            copy.set_position(x, y - 4 * t * (1 - t) * icon.height * HOP_HEIGHT);
        }, () => {
            this._hops.get(app)?.end();
            if (app.state === Shell.AppState.STARTING && count < MOST_HOPS)
                this._hop(app, count + 1);
        });
        this._hops.set(app, {end});
    }
}
