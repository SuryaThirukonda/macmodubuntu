import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import {ControlsState} from 'resource:///org/gnome/shell/ui/overviewControls.js';
import {AppsPanel} from './appsPanel.js';
import {Banners} from './banners.js';
import {ControlCenter} from './controlCenter.js';
import {Desktops} from './desktops.js';
import {DesktopWidgets} from './desktopWidgets.js';
import {AppWindows, Dock} from './dock.js';
import {forgetEvents} from './events.js';
import {Genie} from './genie.js';
import {Gestures} from './gestures.js';
import {MissionControl} from './missionControl.js';
import {NotificationCenter} from './notificationCenter.js';
import {Shortcuts} from './shortcuts.js';
import {ShowDesktop} from './showDesktop.js';
import {Spotlight} from './spotlight.js';
import {WindowGlass} from './windowGlass.js';

export default class MacMotion extends Extension {
    enable() {
        const settings = this._settings = this.getSettings();
        const has = key => this._on.has(key);
        const dock = this.dock = new Dock();
        const apps = this.apps = new AppsPanel(() => dock.launcherX);
        const missionControl = this.missionControl = new MissionControl(text => has('search') && spotlight.open(text));
        const center = this.notificationCenter = new NotificationCenter(
            () => (has('widgets') ? () => widgets.gallery.open() : null));
        const genie = new Genie(dock);
        const showDesktop = this.showDesktop = new ShowDesktop();
        const gestures = this.gestures = new Gestures(missionControl, showDesktop, () => (has('apps-panel') ? apps : null));
        const spotlight = this.spotlight = new Spotlight(() => [
            has('mission-control') && ['Mission Control', 'focus-windows-symbolic', () => missionControl.open()],
            has('mission-control') && ['Show Desktop', 'user-desktop-symbolic', () => showDesktop.toggle()],
            has('apps-panel') && ['Show All Apps', 'view-app-grid-symbolic', () => apps.open()],
            has('widgets') && ['Edit Widgets', 'applications-utilities-symbolic', () => widgets.gallery.open()],
            has('notification-center') && ['Notification Center', 'preferences-system-notifications-symbolic', () => center.open()],
        ].filter(Boolean));

        const windowGlass = new WindowGlass();
        const widgets = this.widgets = new DesktopWidgets(settings, this.dir.get_child('widgets'), missionControl,
            clear => {
                dock.fade(clear);
                if (has('mission-control'))
                    clear ? showDesktop.open() : showDesktop.close();
            });

        // Each switch in the settings turns these parts on and off, right away.
        this._parts = {
            'control-center': [new ControlCenter()],
            'notification-center': [center],
            'banners': [new Banners()],
            'mission-control': [missionControl, new AppWindows(missionControl), showDesktop, gestures],
            'desktops': [new Desktops()],
            'apps-panel': [apps],
            'dock-hop': [dock],
            'genie': [genie],
            'search': [spotlight, this._searchKeyAndButton(spotlight)],
            'widgets': [widgets],
            'finder-glass': [{enable: () => windowGlass.setGlass(true), disable: () => windowGlass.setGlass(false)}],
        };
        this._always = [this._overview(has), new Shortcuts(settings, genie), windowGlass];
        this._on = new Set();
        this._always.forEach(part => part.enable());
        for (const key of Object.keys(this._parts)) {
            settings.connectObject(`changed::${key}`, () => this._apply(key), this);
            this._apply(key);
        }
    }

    disable() {
        this._settings.disconnectObject(this);
        [...this._on].reverse().forEach(key => this._apply(key, false));
        this._always.reverse().forEach(part => part.disable());
        forgetEvents();
        this._parts = this._always = this._on = this._settings = null;
        this.dock = this.apps = this.missionControl = this.notificationCenter = this.showDesktop = null;
        this.gestures = this.spotlight = this.widgets = null;
    }

    _apply(key, on = this._settings.get_boolean(key)) {
        if (on === this._on.has(key))
            return;
        if (on) {
            this._on.add(key);
            this._parts[key].forEach(part => part.enable());
        } else {
            this._on.delete(key);
            [...this._parts[key]].reverse().forEach(part => part.disable());
        }
    }

    /** The Super key, the dock's launcher and other extensions all ask GNOME's overview for these. */
    _overview(has) {
        const {overview} = Main;
        const {prototype} = overview.constructor;
        return {
            enable: () => {
                overview.toggle = () => {
                    if (overview.visible)
                        overview.hide();
                    else if (this.apps.isOpen)
                        this.apps.close();
                    else if (has('mission-control'))
                        this.missionControl.toggle();
                    else
                        prototype.toggle.call(overview);
                };
                overview.show = state => {
                    if (state === ControlsState.APP_GRID && has('apps-panel'))
                        this.apps.open();
                    else if (state !== ControlsState.APP_GRID && has('mission-control'))
                        this.missionControl.open();
                    else
                        prototype.show.call(overview, state);
                };
                // The dock and everything else that brings up a window says this too.
                overview.hide = () => {
                    // Ubuntu's desktop icons "bring up" the front window by themselves after every change of
                    // desktop, which must not close Mission Control. Nobody chose a window then.
                    if (this.missionControl.isOpen && new Error().stack.includes('/ding@'))
                        return;
                    this.missionControl.close(global.display.focus_window);
                    prototype.hide.call(overview);
                };
                overview.focusSearch = () => (has('search') ? this.spotlight.open() : prototype.focusSearch.call(overview));
            },
            disable: () => {
                delete overview.toggle;
                delete overview.show;
                delete overview.hide;
                delete overview.focusSearch;
            },
        };
    }

    _searchKeyAndButton(spotlight) {
        let button;
        return {
            enable: () => {
                Main.wm.addKeybinding('spotlight', this._settings, Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
                    Shell.ActionMode.NORMAL | Shell.ActionMode.POPUP | Shell.ActionMode.OVERVIEW, () => spotlight.toggle());
                button = new PanelMenu.Button(0.5, 'Search', true);
                button.add_child(new St.Icon({icon_name: 'edit-find-symbolic', style_class: 'system-status-icon'}));
                button.connect('button-press-event', () => spotlight.toggle());
                Main.panel.addToStatusArea('mac-motion-search', button, 0, 'right');
            },
            disable: () => {
                Main.wm.removeKeybinding('spotlight');
                button.destroy();
            },
        };
    }
}
