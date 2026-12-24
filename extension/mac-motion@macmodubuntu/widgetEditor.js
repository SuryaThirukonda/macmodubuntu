// A widget's options, in a small glass dialog. What was changed is saved when the dialog closes.
import Clutter from 'gi://Clutter';
import GWeather from 'gi://GWeather?version=4.0';
import St from 'gi://St';
import {GLASS, Overlay} from './overlay.js';
import {Spring, clamp01} from './spring.js';

const WIDTH = 380;

/** Every city GNOME knows, once: [{name, place, latitude, longitude, timezone}]. Needs no internet. */
let cities = null;
function allCities() {
    if (cities)
        return cities;
    cities = [];
    const walk = (location, above) => {
        for (let child = location.next_child(null); child; child = location.next_child(child)) {
            const name = child.get_name();
            if (child.get_level() === GWeather.LocationLevel.CITY && child.has_coords()) {
                const [latitude, longitude] = child.get_coords();
                cities.push({name, place: [name, ...above].join(', '), latitude, longitude, timezone: child.get_timezone()?.get_identifier() ?? null});
            } else if (child.get_level() < GWeather.LocationLevel.CITY) {
                walk(child, child.get_level() === GWeather.LocationLevel.REGION ? above : [name, ...above]);
            }
        }
    };
    walk(GWeather.Location.get_world(), []);
    return cities;
}

const plain = text => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

export function findCities(text, limit = 5) {
    const words = plain(text).split(/[\s,]+/).filter(Boolean);
    if (!words.length)
        return [];
    return allCities().filter(({place}) => {
        const parts = plain(place).split(/[\s,-]+/);
        return words.every(word => parts.some(part => part.startsWith(word)));
    }).sort((a, b) => plain(b.name).startsWith(words[0]) - plain(a.name).startsWith(words[0]) ||
        a.name.length - b.name.length || a.place.localeCompare(b.place)).slice(0, limit);
}

export class WidgetEditor extends Overlay {
    constructor() {
        super();
        this._spring = new Spring({onUpdate: v => {
            this._panel.set_scale(0.9 + 0.1 * v, 0.9 + 0.1 * v);
            this._panel.opacity = Math.round(255 * clamp01(v * 1.6));
        }});
    }

    disable() {
        this._spring.stop();
        this._destroyLayer();
    }

    /** Shows the options of a kind; save(values) gets what was changed. */
    edit(kind, options, saved, save) {
        this._spring.stop();
        this._destroyLayer();
        this.isOpen = true;
        this._createLayer();
        this._changed = {};
        this._save = save;
        const box = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, style: 'spacing: 12px;', x_expand: true});
        this._panel = new St.Bin({style_class: `mm-editor ${GLASS}`, reactive: true, width: WIDTH, child: box});
        this._panel.set_pivot_point(0.5, 0.5);
        box.add_child(new St.Label({style_class: 'mm-w-title', text: kind.name, x_align: Clutter.ActorAlign.CENTER}));
        for (const option of options) {
            const row = this._row(option, saved?.[option.key] ?? option.value ?? null);
            box.add_child(row);
        }
        const done = new St.Button({style_class: 'mm-gallery-done', label: 'Done', can_focus: true, x_expand: true, height: 36});
        done.connect('clicked', () => this.close());
        box.add_child(done);
        const middle = new St.Bin({width: this._monitor.width, height: this._monitor.height, child: this._panel});
        this.actor.add_child(middle);
        middle.reactive = false;
        this._spring.set(0);
        this._spring.to(1, {response: 0.36, damping: 0.8});
        this._first?.grab_key_focus();
        this._first = null;
    }

    close() {
        if (!this.isOpen)
            return;
        this.isOpen = false;
        this._releaseInput();
        const save = this._save;
        if (Object.keys(this._changed).length)
            save(this._changed);
        this._spring.to(0, {response: 0.24, damping: 1, onDone: () => this._destroyLayer()});
    }

    _row({key, name, type, choices = [], lines = 1}, value) {
        const set = v => (this._changed[key] = v);
        const row = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, style: 'spacing: 5px;'});
        const label = new St.Label({style_class: 'mm-w-note', text: name});
        if (type === 'toggle') {
            const button = new St.Button({style_class: 'mm-choice', toggle_mode: true, checked: !!value, label: value ? 'On' : 'Off', can_focus: true});
            button.connect('notify::checked', () => {
                button.label = button.checked ? 'On' : 'Off';
                set(button.checked);
            });
            label.x_expand = true;
            label.y_align = Clutter.ActorAlign.CENTER;
            row.orientation = Clutter.Orientation.HORIZONTAL;
            row.add_child(label);
            row.add_child(button);
            return row;
        }
        row.add_child(label);
        if (type === 'choice') {
            // A choice is a word, or [value, word] when what is saved should be something else.
            const buttons = choices.map(entry => {
                const [choice, word] = Array.isArray(entry) ? entry : [entry, entry];
                const button = new St.Button({style_class: 'mm-choice', label: `${word}`, checked: choice === value, can_focus: true});
                button.connect('clicked', () => {
                    buttons.forEach(b => (b.checked = b === button));
                    set(choice);
                });
                row.add_child(button);
                return button;
            });
            return row;
        }

        const entry = new St.Entry({
            style_class: 'mm-editor-entry', can_focus: true, x_expand: true,
            text: type === 'city' ? value?.place ?? '' : `${value ?? ''}`, hint_text: type === 'city' ? 'Type the name of a city' : '',
        });
        this._first ??= entry;
        row.add_child(entry);
        const text = entry.clutter_text;
        if (type === 'text') {
            if (lines > 1) {
                text.set({single_line_mode: false, activatable: false, line_wrap: true});
                entry.style = `min-height: ${lines * 19}px;`;
                text.y_align = Clutter.ActorAlign.START;
            } else {
                text.connect('activate', () => this.close());
            }
            text.connect('text-changed', () => set(entry.text));
            return row;
        }

        const results = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, style: 'spacing: 2px;'});
        row.add_child(results);
        let choosing = false;
        const choose = city => {
            set(city);
            choosing = true;
            entry.text = city?.place ?? '';
            choosing = false;
            results.destroy_all_children();
        };
        text.connect('text-changed', () => {
            if (choosing)
                return;
            results.destroy_all_children();
            if (!entry.text.trim())
                set(null);
            for (const city of findCities(entry.text)) {
                const button = new St.Button({style_class: 'mm-city', can_focus: true, accessible_name: city.place,
                    child: new St.Label({text: city.place, x_expand: true, x_align: Clutter.ActorAlign.START})});
                button.connect('clicked', () => choose(city));
                results.add_child(button);
            }
        });
        text.connect('activate', () => {
            const [first] = results.get_n_children() ? findCities(entry.text, 1) : [];
            if (first)
                choose(first);
            else
                this.close();
        });
        return row;
    }
}
