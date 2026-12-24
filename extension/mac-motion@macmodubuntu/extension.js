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
import {Dock} from './dock.js';
import {Genie} from './genie.js';
import {MissionControl} from './missionControl.js';
import {NotificationCenter} from './notificationCenter.js';
import {Spotlight} from './spotlight.js';

export default class MacMotion extends Extension {
    enable() {
        const dock = this.dock = new Dock();
        const apps = this.apps = new AppsPanel();
        const missionControl = this.missionControl = new MissionControl(text => this.spotlight.open(text));
        const center = this.notificationCenter = new NotificationCenter();
        const spotlight = this.spotlight = new Spotlight([
            ['Mission Control', 'focus-windows-symbolic', () => missionControl.open()],
            ['Show All Apps', 'view-app-grid-symbolic', () => apps.open(dock.launcherX)],
            ['Notification Center', 'preferences-system-notifications-symbolic', () => center.open()],
        ]);
        this._parts = [new ControlCenter(), new Banners(), new Desktops(), missionControl,
            apps, center, dock, new Genie(dock), spotlight];
        this._parts.forEach(part => part.enable());

        // The Super key and the dock's launcher both go through these two. A swipe up on the touchpad
        // still opens GNOME's own overview, and Super closes it.
        Main.overview.toggle = () => {
            if (Main.overview.visible)
                Main.overview.hide();
            else if (apps.isOpen)
                apps.close();
            else
                missionControl.toggle();
        };
        Main.overview.show = state =>
            (state === ControlsState.APP_GRID ? apps.open(dock.launcherX) : missionControl.open());

        Main.wm.addKeybinding('spotlight', this.getSettings(), Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
            Shell.ActionMode.NORMAL | Shell.ActionMode.POPUP | Shell.ActionMode.OVERVIEW, () => spotlight.toggle());
        this._searchButton = new PanelMenu.Button(0.5, 'Search', true);
        this._searchButton.add_child(new St.Icon({icon_name: 'edit-find-symbolic', style_class: 'system-status-icon'}));
        this._searchButton.connect('button-press-event', () => spotlight.toggle());
        Main.panel.addToStatusArea('mac-motion-search', this._searchButton, 0, 'right');
    }

    disable() {
        delete Main.overview.toggle;
        delete Main.overview.show;
        Main.wm.removeKeybinding('spotlight');
        this._searchButton.destroy();
        this._parts.reverse().forEach(part => part.disable());
        this._parts = this.dock = this.apps = this.missionControl = this.notificationCenter = this.spotlight = this._searchButton = null;
    }
}
