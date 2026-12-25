// Widgets on the desktop: above the wallpaper and the desktop icons, below every window. This file places,
// moves and saves them; what is in one is a file in widgets/ or in ~/.local/share/mac-motion/widgets.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import St from 'gi://St';
import * as BoxPointer from 'resource:///org/gnome/shell/ui/boxpointer.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {WorkspaceBackground} from 'resource:///org/gnome/shell/ui/workspaceAnimation.js';
import {GLASS} from './overlay.js';
import {Snapshot} from './snapshot.js';
import {Spring, clamp01} from './spring.js';
import {WidgetEditor} from './widgetEditor.js';
import {WidgetGallery} from './widgetGallery.js';
import {GAP, Kit, SIZES} from './widgetKit.js';

const STEP = (SIZES.small[0] + GAP) / 2;    // widgets snap to halves of a small one
const DOCK = 104;                           // the dock's room at the bottom
const SIZE_NAMES = {small: 'Small', medium: 'Medium', large: 'Large'};
const FIRST = [                             // what is there before anything was chosen
    {kind: 'clock', size: 'small', side: 'left', column: 0, row: 0},
    {kind: 'calendar', size: 'small', side: 'left', column: 2, row: 0},
    {kind: 'weather', size: 'medium', side: 'left', column: 0, row: 2},
];

export const userFolder = () => Gio.File.new_for_path(GLib.build_filenamev([GLib.get_user_data_dir(), 'mac-motion', 'widgets']));

/** The glass plate with a widget in it. Also used by the gallery, which shows real widgets. */
export class Plate {
    constructor(id, kind, size, options, calls = {}) {
        this.actor = new St.Widget({style_class: `mm-widget mm-plate ${GLASS}`});
        this._calls = calls;
        // A little darker than the glass alone, so that words can be read on a bright wallpaper.
        this._shade = new St.Widget({style_class: 'mm-shade'});
        this.actor.add_child(this._shade);
        this.actor.connect('destroy', () => this.kit.remove());
        this.fill(id, kind, size, options);
    }

    /** Draws the widget anew. The plate itself stays, because a new one would be without its glass at first. */
    fill(id, kind, size, options) {
        const old = this.kit;
        old?.remove();
        old?.root.destroy();
        this.id = id;
        this.failed = false;
        this._kind = kind;
        const [width, height] = SIZES[size];
        this.actor.set_size(width, height);
        this._shade.set_size(width, height);
        const kit = this.kit = new Kit(kind, size, options, {
            setOption: () => {}, edit: () => {}, ...this._calls, failed: e => this.kit === kit && this._fail(e),
        });
        this.actor.add_child(kit.root);
        kit.run(() => kind.build(kit));
    }

    _fail(e) {
        console.error(`Mac Motion widget "${this.id}": ${e.message ?? e}\n${e.stack ?? ''}`);
        this.failed = true;
        this.kit.remove();
        const {root} = this.kit;
        root.destroy_all_children();
        const label = (text, look) => {
            const l = new St.Label({text, style_class: `mm-w-${look}`});
            l.clutter_text.line_wrap = true;
            root.add_child(l);
        };
        label(this._kind.name ?? this.id, 'title');
        label('This widget has a mistake in it and was stopped.', 'note');
    }
}

/** One widget on the desktop. */
class Card {
    constructor(owner, data) {
        this._owner = owner;
        this.data = data;
        this.actor = new Clutter.Actor();
        this._x = new Spring({response: 0.36, damping: 0.8, epsilon: 0.3, onUpdate: v => (this.actor.x = v)});
        this._y = new Spring({response: 0.36, damping: 0.8, epsilon: 0.3, onUpdate: v => (this.actor.y = v)});
        this._lift = new Spring({value: 1, response: 0.3, damping: 0.75, onUpdate: v => this.actor.set_scale(v, v)});
        this._show = new Spring({response: 0.42, damping: 0.78, onUpdate: v => {
            this.actor.opacity = Math.round(255 * clamp01(v * 1.6));
            this.actor.set_scale(0.8 + 0.2 * v, 0.8 + 0.2 * v);
        }});
        this.actor.set_pivot_point(0.5, 0.5);
        this.actor.connect('destroy', () => [this._x, this._y, this._lift, this._show].forEach(s => s.stop()));
        this._badge = new St.Button({
            style_class: 'mm-badge', x: -9, y: -9, width: 26, height: 26, visible: false,
            child: new St.Icon({icon_name: 'list-remove-symbolic', icon_size: 14}),
        });
        this._badge.connect('clicked', () => owner.remove(this));
        this.build();
        this._show.set(0);
        this._show.to(1);
    }

    get size() {
        return SIZES[this.data.size];
    }

    build() {
        const {data, _owner: owner} = this;
        const content = [data.kind, owner.kinds.get(data.kind), data.size, data.options];
        this.actor.set_size(...this.size);
        if (this._plate) {
            this._plate.fill(...content);
            return;
        }
        this._plate = new Plate(...content, {
            setOption: (key, value) => owner.setOptions(this, {[key]: value}),
            edit: () => owner.edit(this),
        });
        const {actor} = this._plate;
        this.actor.add_child(actor);
        this.actor.add_child(this._badge);
        actor.reactive = true;
        actor.connect('button-press-event', (_a, event) => this._press(event));
        actor.connect('motion-event', (_a, event) => this._move(event));
        actor.connect('button-release-event', () => this._release());
    }

    editing(on) {
        this._badge.visible = on;
    }

    moveTo(x, y, jump = false) {
        for (const [spring, v] of [[this._x, x], [this._y, y]])
            jump ? spring.set(v) : spring.to(v);
    }

    leave() {
        this.actor.get_children().forEach(child => (child.reactive = false));
        this._show.to(0, {response: 0.25, damping: 1, onDone: () => this.actor.destroy()});
    }

    _press(event) {
        const [x, y] = event.get_coords();
        if (event.get_button() === Clutter.BUTTON_SECONDARY) {
            this._owner.menu(this, x, y);
            return Clutter.EVENT_STOP;
        }
        if (event.get_button() !== Clutter.BUTTON_PRIMARY || this._held)
            return Clutter.EVENT_PROPAGATE;
        this._held = {x, y, dx: x - this.actor.x, dy: y - this.actor.y, moved: false, grab: global.stage.grab(this._plate.actor)};
        return Clutter.EVENT_STOP;
    }

    _move(event) {
        const held = this._held;
        if (!held)
            return Clutter.EVENT_PROPAGATE;
        const [x, y] = event.get_coords();
        if (!held.moved && Math.hypot(x - held.x, y - held.y) < 6)
            return Clutter.EVENT_STOP;
        if (!held.moved) {
            held.moved = true;
            this._lift.to(1.04);
            this.actor.get_parent().set_child_above_sibling(this.actor, null);
        }
        this.moveTo(x - held.dx, y - held.dy, true);
        this._owner.hover(this, x - held.dx, y - held.dy);
        return Clutter.EVENT_STOP;
    }

    _release() {
        const held = this._held;
        if (!held)
            return Clutter.EVENT_PROPAGATE;
        this._held = null;
        held.grab.dismiss();
        if (held.moved) {
            this._lift.to(1);
            this._owner.drop(this);
        } else if (!this._owner.gallery.isOpen) {
            this._plate.kit.clicked?.();
        }
        return Clutter.EVENT_STOP;
    }
}

export class DesktopWidgets {
    /** clearDesktop(on): moves the windows away while widgets are being arranged, and back. */
    constructor(settings, folder, missionControl, clearDesktop) {
        this._settings = settings;
        this._folder = folder;
        this._missionControl = missionControl;
        this.kinds = new Map();
        this.cards = [];
        this.gallery = new WidgetGallery(this, clearDesktop);
        this._editor = new WidgetEditor();
    }

    enable() {
        this._on = true;
        this.layer = new Clutter.Actor({name: 'mac-motion-widgets'});
        this._ghost = new St.Widget({style_class: 'mm-drop', visible: false});
        this.layer.add_child(this._ghost);
        global.window_group.add_child(this.layer);
        this._stack();
        // The desktop icons are a window that is made a desktop only after it has opened.
        const follow = win => win.connectObject('notify::window-type', () => this._stack(), this);
        this._windows().forEach(follow);
        global.display.connectObject('restacked', () => this._stack(), 'window-created', (_d, win) => follow(win),
            'workareas-changed', () => this._arrange(true), this);
        Main.layoutManager.connectObject('monitors-changed', () => this._arrange(true), this);

        // Copies for the desktops in Mission Control and while desktops slide.
        const copy = this._copy = monitor =>
            (monitor.index === Main.layoutManager.primaryIndex ? new Clutter.Clone({source: this.layer}) : null);
        this._missionControl.onDesktop = copy;
        const create = this._createWindows = WorkspaceBackground.prototype._createWindows;
        WorkspaceBackground.prototype._createWindows = function () {
            create.call(this);
            const widgets = copy(this._monitor);
            if (widgets) {
                this.add_child(widgets);
                const picture = new Snapshot(this._monitor);
                this.add_effect(picture);
                ['loaded', 'changed'].forEach(signal => this._bgManager.connect(signal, () => picture.refresh()));
            }
        };

        this._settings.connectObject('changed::desktop-widgets', () => !this._saving && this._rebuild(),
            'changed::edit-widgets', () => this._askedToEdit(), this);

        const own = userFolder();
        try {
            own.make_directory_with_parents(null);
        } catch {}                                  // it is there already
        try {
            this._watch = own.monitor_directory(Gio.FileMonitorFlags.WATCH_MOVES, null);
            this._watch.connect('changed', () => {
                this._reload ??= GLib.timeout_add(GLib.PRIORITY_DEFAULT, 400, () => {
                    this._reload = null;
                    this._load();
                    return GLib.SOURCE_REMOVE;
                });
            });
        } catch (e) {                               // the system watches too many files already
            console.warn(`Mac Motion: new widgets only show after the next log in (${e.message})`);
        }
        this._load();
        this._askedToEdit();
    }

    disable() {
        this._on = false;
        this.gallery.disable();
        this._editor.disable();
        this._menu?.destroy();
        [global.display, Main.layoutManager, this._settings, ...this._windows()]
            .forEach(o => o.disconnectObject(this));
        this._missionControl.onDesktop = null;
        WorkspaceBackground.prototype._createWindows = this._createWindows;
        this._watch?.cancel();
        this._watch = null;
        if (this._reload)
            GLib.source_remove(this._reload);
        this._reload = null;
        this.layer.destroy();
        this.cards = [];
        this.kinds.clear();
    }

    // --- the kinds of widget -----------------------------------------------------------------------

    async _load() {
        const found = [];
        for (const folder of [this._folder, userFolder()]) {
            try {
                const list = folder.enumerate_children('standard::name,time::modified,time::modified-usec', 0, null);
                for (let info = list.next_file(null); info; info = list.next_file(null)) {
                    if (/^[^.].*\.js$/.test(info.get_name()))
                        found.push([info.get_name().slice(0, -3), folder.get_child(info.get_name()).get_uri(), info.get_modification_date_time().format('%s%f')]);
                }
            } catch (e) {
                console.warn(`Mac Motion widgets: ${e.message}`);
            }
        }
        const kinds = new Map(await Promise.all(found.map(async ([id, uri, version]) => {
            const address = `${uri}?v=${version}`;          // an edited file is read again
            const known = this.kinds.get(id);
            if (known?.address === address)
                return [id, known];
            let kind;
            try {
                ({default: kind} = await import(address));
                if (typeof kind?.build !== 'function' || !kind.sizes?.every(size => SIZES[size]))
                    throw new Error('needs a build() function and sizes from small, medium and large');
            } catch (e) {
                kind = {name: id, sizes: ['small', 'medium', 'large'], broken: true, build: () => { throw e; }};
            }
            return [id, {icon: 'application-x-addon-symbolic', name: id, ...kind, address}];
        })));
        if (!this._on)
            return;
        const before = this.kinds;
        this.kinds = kinds;
        if (!before.size) {
            this._rebuild();
            return;
        }
        this.cards.filter(({data}) => kinds.has(data.kind) && kinds.get(data.kind) !== before.get(data.kind)).forEach(card => card.build());
        this._rebuild();
        this.gallery.refresh();
    }

    // --- saving ------------------------------------------------------------------------------------

    /** All widgets as they are saved, also those whose file is missing at the moment. */
    _read() {
        const text = this._settings.get_string('desktop-widgets');
        if (!text)
            return FIRST.map(data => ({...data}));
        try {
            return JSON.parse(text).filter(data => typeof data.kind === 'string' && SIZES[data.size]);
        } catch {
            return [];
        }
    }

    _save() {
        this._saving = true;
        this._settings.set_string('desktop-widgets', JSON.stringify(this._data));
        this._saving = false;
    }

    /** Makes the desktop match what is saved. Cards that are still wanted stay as they are. */
    _rebuild() {
        const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
        const spare = [...this.cards];
        this._data = this._read();
        this.cards = [];
        for (const data of this._data) {
            if (!this.kinds.has(data.kind))
                continue;
            const at = spare.findIndex(card => same(card.data, data));
            const card = at < 0 ? this._add(data) : spare.splice(at, 1)[0];
            card.data = data;
            this.cards.push(card);
        }
        spare.forEach(card => card.leave());
        this._arrange(true);
    }

    _add(data) {
        const card = new Card(this, data);
        card.editing(this.gallery.isOpen);
        this.layer.add_child(card.actor);
        return card;
    }

    // --- places ------------------------------------------------------------------------------------

    _windows() {
        return global.window_group.get_children().map(actor => actor.meta_window).filter(Boolean);
    }

    _stack() {
        const group = global.window_group;
        const children = group.get_children();
        // Not from global.get_window_actors(): the desktop icons take their windows out of that list.
        const desktop = children.filter(a => a.meta_window?.window_type === Meta.WindowType.DESKTOP);
        const below = [Main.layoutManager._backgroundGroup, ...desktop]
            .reduce((a, b) => (children.indexOf(b) > children.indexOf(a) ? b : a));
        if (children.indexOf(this.layer) !== children.indexOf(below) + 1)
            group.set_child_above_sibling(this.layer, below);
    }

    /** Every spot a widget of this size can snap to: those on the left half count from the left edge,
     *  the others from the right, so they keep to their edge on a display of another size. */
    _spots(width, height) {
        const monitor = Main.layoutManager.primaryMonitor;
        const top = Main.panel.height + GAP;
        if (!Number.isFinite(top))                  // no bar, see _arrange()
            return [];
        const rows = Math.max(0, Math.floor((monitor.height - DOCK - top - height) / STEP));
        const columns = Math.max(0, Math.floor((monitor.width / 2 - GAP - width / 2) / STEP));
        const spots = [];
        for (let row = 0; row <= rows; row++) {
            for (let column = 0; column <= columns; column++) {
                const y = top + row * STEP;
                spots.push({side: 'left', column, row, x: GAP + column * STEP, y},
                    {side: 'right', column, row, x: monitor.width - GAP - width - column * STEP, y});
            }
        }
        return spots;
    }

    /** The free spot nearest to x, y, or null. */
    _nearest([width, height], x, y, others) {
        const free = spot => !others.some(({place, size}) => place &&
            spot.x < place.x + size[0] + GAP - 1 && place.x < spot.x + width + GAP - 1 &&
            spot.y < place.y + size[1] + GAP - 1 && place.y < spot.y + height + GAP - 1);
        return this._spots(width, height).filter(free)
            .reduce((a, b) => (a && Math.hypot(a.x - x, a.y - y) <= Math.hypot(b.x - x, b.y - y) ? a : b), null);
    }

    /** Puts every widget where it was saved, or as near to it as there is room. */
    _arrange(jump = false) {
        const monitor = Main.layoutManager.primaryMonitor;
        // When GNOME shuts down, the bar goes first and its height becomes -Infinity: that many rows never end.
        if (!monitor || !Number.isFinite(Main.panel.height))
            return;
        this.layer.set({x: monitor.x, y: monitor.y, width: monitor.width, height: monitor.height});
        const placed = [];
        for (const card of this.cards) {
            const {side = 'left', column = 0, row = 0} = card.data;
            const [width] = card.size;
            const x = side === 'right' ? monitor.width - GAP - width - column * STEP : GAP + column * STEP;
            card.place = this._nearest(card.size, x, Main.panel.height + GAP + row * STEP, placed);
            card.actor.visible = !!card.place;
            if (card.place) {
                card.moveTo(card.place.x, card.place.y, jump);
                placed.push(card);
            }
        }
    }

    _settle(card, place) {
        card.place = place;
        const {side, column, row} = place;
        Object.assign(card.data, {side, column, row});
        card.moveTo(place.x, place.y);
        this._save();
    }

    /** While a card is dragged, an outline shows where it will land. */
    hover(card, x, y) {
        const place = this._nearest(card.size, x, y, this.cards.filter(c => c !== card));
        this._landing = place;
        this._ghost.visible = !!place;
        if (place)
            this._ghost.set({x: place.x, y: place.y, width: card.size[0], height: card.size[1]});
    }

    drop(card) {
        this._ghost.hide();
        const place = this._landing ?? card.place;
        this._landing = null;
        this._settle(card, place);
    }

    // --- changes -----------------------------------------------------------------------------------

    /** Adds a widget at the first free spot from the top left. Returns false when the desktop is full. */
    add(kind, size) {
        const place = this._nearest(SIZES[size], 0, 0, this.cards);
        if (!place)
            return false;
        const data = {kind, size};
        const card = this._add(data);
        this._data.push(data);
        this.cards.push(card);
        card.moveTo(place.x, place.y, true);
        this._settle(card, place);
        return true;
    }

    remove(card) {
        this.cards = this.cards.filter(c => c !== card);
        this._data = this._data.filter(data => data !== card.data);
        this._save();
        card.leave();
    }

    resize(card, size) {
        const others = this.cards.filter(c => c !== card);
        const place = this._nearest(SIZES[size], card.place?.x ?? 0, card.place?.y ?? 0, others);
        if (!place)
            return;
        card.data.size = size;
        card.build();
        this._settle(card, place);
    }

    setOptions(card, values) {
        card.data.options = {...card.data.options, ...values};
        this._save();
        card.build();
    }

    edit(card) {
        const kind = this.kinds.get(card.data.kind);
        const options = (kind.options ?? []).filter(o => !o.sizes || o.sizes.includes(card.data.size));
        if (options.length)
            this._editor.edit(kind, options, card.data.options, values => this.cards.includes(card) && this.setOptions(card, values));
    }

    menu(card, x, y) {
        this._menu?.destroy();
        const kind = this.kinds.get(card.data.kind);
        Main.layoutManager.setDummyCursorGeometry(x, y, 0, 0);
        const menu = this._menu = new PopupMenu.PopupMenu(Main.layoutManager.dummyCursor, 0, St.Side.TOP);
        menu.actor.add_style_class_name('background-menu');
        if (kind.sizes.length > 1) {
            for (const size of kind.sizes) {
                const item = menu.addAction(SIZE_NAMES[size], () => this.resize(card, size));
                item.setOrnament(size === card.data.size ? PopupMenu.Ornament.CHECK : PopupMenu.Ornament.NO_DOT);
            }
            menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        }
        if (kind.options?.length)
            menu.addAction(`Edit “${kind.name}”`, () => this.edit(card));
        menu.addAction('Remove Widget', () => this.remove(card));
        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        menu.addAction('Edit Widgets', () => this.gallery.open());
        Main.uiGroup.add_child(menu.actor);
        menu.actor.hide();
        new PopupMenu.PopupMenuManager(this.layer).addMenu(menu);
        menu.connect('destroy', () => this._menu === menu && (this._menu = null));
        menu.open(BoxPointer.PopupAnimation.FULL);
    }

    /** While the gallery is open, every card has a badge to remove it. */
    editing(on) {
        this.cards.forEach(card => card.editing(on));
    }

    /** suryaOS asks for the gallery by setting this key. */
    _askedToEdit() {
        if (!this._settings.get_boolean('edit-widgets'))
            return;
        this._settings.reset('edit-widgets');
        this.gallery.open();
    }
}
