// Apps: the glass panel that replaced Launchpad in macOS 26. Springs up from the dock icon.
import Clutter from 'gi://Clutter';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {GLASS, Overlay} from './overlay.js';
import {Spring, clamp01, lerp} from './spring.js';

const PANEL = {width: 800, height: 560, columns: 7};
const CELL = {width: 104, height: 112, icon: 64};
const ROWS_IN_VIEW = 5;

export class AppsPanel extends Overlay {
    /** originX(): where on screen the panel should appear to grow from, or null. */
    constructor(originX) {
        super();
        this._originX = originX;
    }

    enable() {
        this._spring = new Spring({
            onUpdate: v => {
                const scale = lerp(0.55, 1, v);
                this._panel.set_scale(scale, scale);
                this._panel.opacity = Math.round(255 * clamp01(v * 1.8));
            },
        });
    }

    disable() {
        this._spring.stop();
        this._destroyLayer();
    }

    open() {
        this.isOpen = true;
        if (!this.actor)
            this._build(this._originX());
        else
            this._takeInput();
        this._spring.to(1, {response: 0.4, damping: 0.78, onDone: () => this._addRows()});
        global.stage.set_key_focus(this._entry.clutter_text);
    }

    close() {
        if (!this.isOpen)
            return;
        this.isOpen = false;
        this._releaseInput();
        this._spring.to(0, {response: 0.24, damping: 1, onDone: () => this._destroyLayer()});
    }

    _build(originX) {
        this._createLayer(null, Main.layoutManager.currentMonitor);
        const {width, height, x} = this._monitor;
        const left = Math.round((width - PANEL.width) / 2);
        const panel = this._panel = new St.Widget({
            style_class: `mm-apps ${GLASS}`, reactive: true,
            x: left, y: Math.round((height - PANEL.height) / 2) - 20,
            width: PANEL.width, height: PANEL.height,
        });
        panel.set_pivot_point(originX === null ? 0.5 : clamp01((originX - x - left) / PANEL.width), 1);
        this.actor.add_child(panel);

        this._entry = new St.Entry({
            style_class: 'mm-apps-search', hint_text: 'Search apps', can_focus: true,
            x: 16, y: 16, width: PANEL.width - 32,
            primary_icon: new St.Icon({icon_name: 'edit-find-symbolic', icon_size: 18}),
        });
        panel.add_child(this._entry);
        this._entry.clutter_text.connect('text-changed', () => this._fill());
        this._entry.clutter_text.connect('activate', () => this._cells[0] && this._launch(this._cells[0]));

        this._scroll = new St.ScrollView({
            x: 24, y: 78, width: PANEL.width - 48, height: PANEL.height - 96,
            hscrollbar_policy: St.PolicyType.NEVER, vscrollbar_policy: St.PolicyType.EXTERNAL,
        });
        this._rows = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL});
        this._scroll.child = this._rows;
        panel.add_child(this._scroll);

        const system = Shell.AppSystem.get_default();
        this._apps = system.get_installed()
            .filter(info => info.should_show())
            .map(info => system.lookup_app(info.get_id()))
            .filter(app => app)
            .sort((a, b) => a.get_name().localeCompare(b.get_name()));
        this._fill();
        this._spring.set(0);
    }

    _fill() {
        const query = this._entry.get_text().trim().toLowerCase();
        this._rows.destroy_all_children();
        this._cells = this._apps.filter(app => app.get_name().toLowerCase().includes(query));
        // The rows out of sight come after the panel has opened: all at once would hold it up.
        this._addRows(ROWS_IN_VIEW);
        if (!this._spring.running && this.isOpen && this._spring.value === 1)
            this._addRows();
    }

    _addRows(most = Infinity) {
        for (let i = this._rows.get_n_children() * PANEL.columns; i < this._cells.length && most > 0; i += PANEL.columns, most--) {
            const row = new St.BoxLayout();
            for (const app of this._cells.slice(i, i + PANEL.columns))
                row.add_child(this._createCell(app));
            this._rows.add_child(row);
        }
    }

    _createCell(app) {
        const box = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, y_align: Clutter.ActorAlign.CENTER});
        const icon = app.create_icon_texture(CELL.icon);
        icon.x_align = Clutter.ActorAlign.CENTER;
        box.add_child(icon);
        box.add_child(new St.Label({
            style_class: 'mm-app-label', text: app.get_name(), x_align: Clutter.ActorAlign.CENTER,
        }));
        const cell = new St.Button({style_class: 'mm-app', width: CELL.width, height: CELL.height, child: box});
        cell.connect('clicked', () => this._launch(app));
        return cell;
    }

    _launch(app) {
        this.close();
        app.activate();
    }
}
