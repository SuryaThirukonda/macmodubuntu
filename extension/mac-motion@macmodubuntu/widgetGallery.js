// "Edit Widgets": a glass panel at the bottom of the desktop with every widget in it, really running.
import Clutter from 'gi://Clutter';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Plate} from './desktopWidgets.js';
import {GLASS, Overlay} from './overlay.js';
import {Spring} from './spring.js';
import {GAP, SIZES} from './widgetKit.js';

const PANEL = {width: 1010, height: 452, side: 200, below: 16};
const SPACE = 20;
const SIZE_NAMES = {small: 'Small', medium: 'Medium', large: 'Large'};

export class WidgetGallery extends Overlay {
    constructor(widgets, clearDesktop) {
        super();
        this._widgets = widgets;
        this._clearDesktop = clearDesktop;
        this._spring = new Spring({value: 1, onUpdate: v => (this.actor.translation_y = v * (PANEL.height + 60))});
    }

    disable() {
        if (this.isOpen)
            this._clearDesktop(false);
        this._spring.stop();
        this._listen(false);
        this._destroyLayer();
    }

    open() {
        if (this.isOpen)
            return;
        this.isOpen = true;
        this._clearDesktop(true);
        if (!this.actor) {
            this._build();
            this._spring.set(1);
        }
        // The input stays with the whole screen, so the widgets on the desktop can be moved meanwhile.
        this._takeInput(Shell.ActionMode.POPUP, global.stage);
        this._listen(true);
        this._widgets.editing(true);
        this._spring.to(0, {response: 0.48, damping: 0.86});
    }

    close() {
        if (!this.isOpen)
            return;
        this.isOpen = false;
        this._listen(false);
        this._releaseInput();
        this._widgets.editing(false);
        this._clearDesktop(false);
        this._spring.to(1, {response: 0.34, damping: 1, onDone: () => this._destroyLayer()});
    }

    /** After a widget's file changed. */
    refresh() {
        if (this.actor)
            this._fill();
    }

    _listen(on) {
        if (this._id)
            global.stage.disconnect(this._id);
        this._id = on ? global.stage.connect('captured-event', (_s, event) => {
            const type = event.type();
            if (type === Clutter.EventType.KEY_PRESS && event.get_key_symbol() === Clutter.KEY_Escape) {
                this.close();
                return Clutter.EVENT_STOP;
            }
            if (type !== Clutter.EventType.BUTTON_PRESS)
                return Clutter.EVENT_PROPAGATE;
            const at = global.stage.get_event_actor(event);
            if (this.actor.contains(at) || (at && this._widgets.layer.contains(at)))
                return Clutter.EVENT_PROPAGATE;
            this.close();
            return Clutter.EVENT_STOP;
        }) : 0;
    }

    _build() {
        const monitor = Main.layoutManager.primaryMonitor;
        const width = Math.min(PANEL.width, monitor.width - 80);
        this.actor = new St.Widget({
            style_class: `mm-apps ${GLASS}`, reactive: true, width, height: PANEL.height,
            x: monitor.x + Math.round((monitor.width - width) / 2), y: monitor.y + monitor.height - PANEL.height - PANEL.below,
        });
        Main.uiGroup.add_child(this.actor);
        this._names = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, style: 'spacing: 2px;'});
        const side = new St.ScrollView({
            x: 16, y: 16, width: PANEL.side, height: PANEL.height - 80, child: this._names,
            hscrollbar_policy: St.PolicyType.NEVER, vscrollbar_policy: St.PolicyType.EXTERNAL,
        });
        const done = new St.Button({style_class: 'mm-gallery-done', label: 'Done', x: 16, y: PANEL.height - 52, width: PANEL.side, height: 36});
        done.connect('clicked', () => this.close());
        this._room = width - PANEL.side - 16 - 2 * SPACE;
        this._shelf = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, style: `spacing: ${SPACE}px; padding: ${SPACE}px 0;`});
        const shelf = new St.ScrollView({
            x: PANEL.side + 16 + SPACE, y: 0, width: this._room, height: PANEL.height, child: this._shelf,
            hscrollbar_policy: St.PolicyType.NEVER, vscrollbar_policy: St.PolicyType.EXTERNAL,
        });
        [side, done, shelf].forEach(part => this.actor.add_child(part));
        this._chosen = null;
        this._fill();
    }

    _fill() {
        const kinds = [...this._widgets.kinds].sort((a, b) => a[1].name.localeCompare(b[1].name));
        if (!this._widgets.kinds.has(this._chosen))
            this._chosen = null;
        this._names.destroy_all_children();
        this._names.add_child(this._name(null, 'All Widgets', 'view-app-grid-symbolic'));
        kinds.forEach(([id, {name, icon}]) => this._names.add_child(this._name(id, name, icon)));

        this._shelf.destroy_all_children();
        let row = null, left = 0;
        const put = (item, width) => {
            if (!row || left < width) {
                row = new St.BoxLayout({style: `spacing: ${SPACE}px;`});
                this._shelf.add_child(row);
                left = this._room;
            }
            row.add_child(item);
            left -= width + SPACE;
        };
        if (this._chosen === null) {
            kinds.forEach(([id, kind]) => put(this._item(id, kind, kind.sizes[0], kind.name), SIZES[kind.sizes[0]][0]));
        } else {
            const kind = this._widgets.kinds.get(this._chosen);
            if (kind.description)
                this._shelf.add_child(new St.Label({style_class: 'mm-gallery-text', text: kind.description}));
            kind.sizes.forEach(size => put(this._item(this._chosen, kind, size, SIZE_NAMES[size]), SIZES[size][0]));
        }
    }

    _name(id, name, icon) {
        const inside = new St.BoxLayout({style: 'spacing: 10px;', x_expand: true, x_align: Clutter.ActorAlign.START});
        inside.add_child(new St.Icon({icon_name: icon, icon_size: 16}));
        inside.add_child(new St.Label({text: name, y_align: Clutter.ActorAlign.CENTER}));
        const button = new St.Button({style_class: 'mm-gallery-name', child: inside, x_expand: true, checked: id === this._chosen});
        button.connect('clicked', () => {
            this._chosen = id;
            this._fill();
        });
        return button;
    }

    /** A running widget under a button that adds it to the desktop. */
    _item(id, kind, size, title) {
        const [width, height] = SIZES[size];
        const {actor} = new Plate(id, kind, size, {});
        const button = new St.Button({style_class: 'mm-gallery-add', width, height, accessible_name: `Add ${kind.name}, ${SIZE_NAMES[size]}`});
        const both = new St.Widget({width, height, layout_manager: new Clutter.FixedLayout()});
        both.add_child(actor);
        both.add_child(button);
        both.set_pivot_point(0.5, 0.5);
        const bounce = new Spring({value: 1, response: 0.3, damping: 0.5, onUpdate: v => both.set_scale(v, v)});
        both.connect('destroy', () => bounce.stop());
        button.connect('clicked', () => {
            const added = this._widgets.add(id, size);
            bounce.set(added ? 0.94 : 1.03);
            bounce.to(1);
            if (!added)
                Main.notify('Widgets', 'There is no room left on the desktop. Remove a widget first.');
        });
        const item = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, style: `spacing: ${GAP / 2 + 2}px;`});
        item.add_child(both);
        item.add_child(new St.Label({style_class: 'mm-gallery-label', text: title, x_align: Clutter.ActorAlign.CENTER}));
        return item;
    }
}
