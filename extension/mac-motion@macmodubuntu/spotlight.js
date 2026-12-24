// Search, like Spotlight in macOS 26: one field for apps, files, commands, sums and copied text,
// plus questions to Claude. Super+Space opens it.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Conversation} from './askClaude.js';
import * as Lookups from './lookups.js';
import {GLASS, Overlay} from './overlay.js';
import {Spring, clamp01, lerp} from './spring.js';

const WIDTH = 680;
const FIELD = 56;              // a capsule, so its corner is 28
const INSET = 8;               // 28 - 8 = 20, the corner of a row
const ROW = 48;
const ROWS = 7;
const MODES = [
    {id: 'apps', icon: 'view-app-grid-symbolic', hint: 'Search apps'},
    {id: 'files', icon: 'folder-symbolic', hint: 'Search files'},
    {id: 'actions', icon: 'system-run-symbolic', hint: 'Run a command'},
    {id: 'clipboard', icon: 'edit-paste-symbolic', hint: 'Search copied text'},
];

export class Spotlight extends Overlay {
    /** actions(): [title, icon, run] commands that belong to the rest of the extension. */
    constructor(actions = () => []) {
        super();
        this._actions = actions;
    }

    enable() {
        this.typingPause = 90;             // ms without a key press before files are looked up
        this._clipboard = new Lookups.ClipboardHistory();
        this._shown = new Spring({onUpdate: v => this._place(v)});
        this._height = new Spring({value: FIELD, epsilon: 0.3, onUpdate: () => this._place(this._shown.value)});
        this._buttons = new Spring({value: 1, onUpdate: () => this._place(this._shown.value)});
    }

    disable() {
        [this._shown, this._height, this._buttons].forEach(spring => spring.stop());
        this._destroy();
        this._clipboard.destroy();
        this._clipboard = null;
    }

    /** text: what is already in the field, for someone who started typing elsewhere. */
    open(text = '') {
        this.isOpen = true;
        if (!this.actor)
            this._build();
        else
            this._takeInput();
        if (text) {
            this._entry.set_text(text);
            this._entry.clutter_text.set_cursor_position(-1);
        }
        this._shown.to(1, {response: 0.32, damping: 0.82});
        global.stage.set_key_focus(this._entry.clutter_text);
    }

    close() {
        if (!this.isOpen)
            return;
        this.isOpen = false;
        this._releaseInput();
        this._shown.to(0, {response: 0.2, damping: 1, onDone: () => this._destroy()});
    }

    _destroy() {
        this._lookup?.cancel();
        this._talk?.close();
        this._talk = null;
        this._destroyLayer();
    }

    // --- drawing -----------------------------------------------------------------------------

    _build() {
        this._createLayer(null, Main.layoutManager.currentMonitor);     // the one with the pointer
        this.actor.set_pivot_point(0.5, 0.3);
        this._mode = null;
        this._items = [];
        this._selected = 0;
        this._apps = Lookups.apps();
        this._commands = Lookups.commands(this._actions());
        this._pages = Lookups.settingsPages();

        this._panel = new St.Widget({style_class: `mm-spot ${GLASS}`, reactive: true, clip_to_allocation: true});
        this.actor.add_child(this._panel);
        this._entry = new St.Entry({
            style_class: 'mm-spot-entry', can_focus: true, height: FIELD, y: 0,
            primary_icon: new St.Icon({icon_name: 'edit-find-symbolic', icon_size: 20}),
        });
        this._panel.add_child(this._entry);
        this._entry.clutter_text.connect('text-changed', () => this._mode !== 'ask' && this._find());
        this._entry.clutter_text.connect('key-press-event', (_t, event) => this._key(event));

        this._scroll = new St.ScrollView({
            style_class: 'mm-spot-scroll',
            x: INSET, y: FIELD,
            hscrollbar_policy: St.PolicyType.NEVER, vscrollbar_policy: St.PolicyType.EXTERNAL,
        });
        this._list = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL});
        this._scroll.child = this._list;
        this._panel.add_child(this._scroll);

        this._modeButtons = MODES.map(mode => {
            const button = new St.Button({
                style_class: `mm-spot-mode ${GLASS}`, width: FIELD, height: FIELD, toggle_mode: true,
                accessible_name: mode.hint, child: new St.Icon({icon_name: mode.icon, icon_size: 20}),
            });
            button.connect('clicked', () => this._setMode(this._mode === mode.id ? null : mode.id));
            this.actor.insert_child_below(button, this._panel);
            return button;
        });
        this._height.set(FIELD);
        this._buttons.set(1);
        this._setMode(null);
        this._shown.set(0);
    }

    /** Puts everything where the three springs say it is. */
    _place(shown) {
        if (!this.actor)
            return;
        const spread = this._buttons.value;                       // 1 = the four buttons are out
        const room = MODES.length * (FIELD + INSET);
        const width = Math.round(WIDTH - room * clamp01(spread));
        const left = Math.round((this._monitor.width - WIDTH) / 2);
        const top = Math.round(this._monitor.height * 0.22);
        this._panel.set({x: left, y: top, width, height: Math.round(this._height.value)});
        this._entry.width = width;
        this._scroll.width = width - 2 * INSET;
        this._scroll.height = Math.max(0, Math.round(this._height.value) - FIELD - INSET);
        this._modeButtons.forEach((button, i) => {
            // They slide out from behind the field's right end, one after another.
            const out = clamp01(spread) * clamp01(shown * 1.5 - i * 0.12);
            const home = left + WIDTH - FIELD;
            button.set({x: Math.round(lerp(left + width - FIELD, home - (MODES.length - 1 - i) * (FIELD + INSET), out)), y: top});
            button.opacity = Math.round(255 * out);
            button.visible = out > 0.01;
        });
        const scale = lerp(0.94, 1, shown);
        this.actor.set_scale(scale, scale);
        this.actor.opacity = Math.round(255 * clamp01(shown * 1.6));
    }

    _resize(content) {
        const height = content > 0 ? FIELD + Math.min(content, ROWS * ROW) + INSET : FIELD;
        if (height !== this._height.target)
            this._height.to(height, {response: 0.3, damping: 0.9});
        const out = this._mode === 'ask' || (this._entry.get_text() !== '' && !this._mode) ? 0 : 1;
        if (out !== this._buttons.target)
            this._buttons.to(out, {response: 0.34, damping: 0.86});
    }

    // --- searching ---------------------------------------------------------------------------

    _setMode(id) {
        this._mode = id;
        const mode = MODES.find(m => m.id === id);
        this._modeButtons.forEach((button, i) => (button.checked = MODES[i].id === id));
        this._entry.hint_text = id === 'ask' ? 'Ask a follow-up' : mode?.hint ?? 'Search or ask';
        this._entry.primary_icon.icon_name = id === 'ask' ? 'user-available-symbolic' : mode?.icon ?? 'edit-find-symbolic';
        this._find();
        global.stage.set_key_focus(this._entry.clutter_text);
    }

    _find() {
        this._lookup?.cancel();
        const cancel = this._lookup = new Gio.Cancellable();
        const typed = this._entry.get_text().trim();
        const query = typed.toLowerCase();
        const {ranked} = Lookups;
        let items = [];
        if (this._mode === 'apps') {
            items = query ? ranked(this._apps, query, 40) : this._apps.slice(0, 40);
        } else if (this._mode === 'actions') {
            items = query ? ranked([...this._commands, ...this._pages], query, 40) : this._commands;
        } else if (this._mode === 'clipboard') {
            items = this._clipboard.results().filter(item => item.title.toLowerCase().includes(query));
        } else if (!this._mode && query) {
            const result = Lookups.answer(typed);
            if (result !== null) {
                items.push({title: result, note: typed, kind: 'Enter to copy', icon: 'accessories-calculator-symbolic', big: true,
                    run: () => St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, result.replaceAll(',', ''))});
            }
            items.push(...ranked(this._apps, query, 4), ...ranked(this._commands, query, 3), ...ranked(this._pages, query, 2));
        }
        const ask = {title: `Ask Claude: ${typed}`, kind: 'Tab', icon: 'user-available-symbolic', badge: 'mm-spot-badge-ask',
            keepOpen: true, run: () => this._ask(typed)};
        const show = found => this._show(!this._mode && query ? [...items, ...found, ask] : [...items, ...found]);
        show([]);
        if (query && (!this._mode || this._mode === 'files')) {
            GLib.timeout_add(GLib.PRIORITY_DEFAULT, this.typingPause, () => {
                if (!cancel.is_cancelled()) {
                    Lookups.files(query, this._mode === 'files' ? 30 : 3, cancel)
                        .then(found => !cancel.is_cancelled() && this.actor && found.length && show(found))
                        .catch(e => console.warn(`file search: ${e}`));
                }
                return GLib.SOURCE_REMOVE;
            });
        }
    }

    _show(items) {
        this._items = items;
        this._list.destroy_all_children();
        this._list.remove_style_class_name('mm-spot-talk');
        this._rows = items.map((item, i) => this._row(item, i));
        this._rows.forEach(row => this._list.add_child(row));
        this._select(0);
        this._resize(items.length * ROW);
    }

    _row(item, index) {
        const box = new St.BoxLayout({style_class: 'mm-spot-inside', y_align: Clutter.ActorAlign.CENTER, x_expand: true});
        const middle = Clutter.ActorAlign.CENTER;
        let picture = item.texture?.(32);
        if (!picture && item.gicon)
            picture = new St.Icon({gicon: item.gicon, icon_size: 32, style_class: 'mm-spot-icon'});
        if (!picture) {
            picture = new St.Bin({
                style_class: `mm-spot-badge ${item.badge ?? ''}`, width: 32, height: 32,
                child: new St.Icon({icon_name: item.icon, icon_size: 18}),
            });
        }
        picture.y_align = middle;
        const words = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, y_align: middle, x_expand: true});
        const title = new St.Label({style_class: item.big ? 'mm-spot-answer-big' : 'mm-spot-title', text: item.title});
        title.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        words.add_child(title);
        if (item.note && !item.big)
            words.add_child(new St.Label({style_class: 'mm-spot-note', text: item.note}));
        box.add_child(picture);
        box.add_child(words);
        box.add_child(new St.Label({style_class: 'mm-spot-note', text: item.kind, y_align: middle}));
        const row = new St.Button({style_class: 'mm-spot-row', height: ROW, child: box, x_expand: true});
        row.connect('clicked', () => {
            this._select(index);
            this._run();
        });
        return row;
    }

    _select(index) {
        if (!this._rows?.length)
            return;
        this._rows[this._selected]?.set_checked(false);
        this._selected = Math.max(0, Math.min(index, this._rows.length - 1));
        this._rows[this._selected].set_checked(true);
        const bar = this._scroll.vadjustment;
        const top = this._selected * ROW;
        const view = Math.min(this._rows.length, ROWS) * ROW;
        if (top < bar.value)
            bar.value = top;
        else if (top + ROW > bar.value + view)
            bar.value = top + ROW - view;
    }

    _run() {
        const item = this._items[this._selected];
        if (!item)
            return;
        if (!item.keepOpen)
            this.close();
        item.run();
    }

    _key(event) {
        const key = event.get_key_symbol();
        const control = event.get_state() & Clutter.ModifierType.CONTROL_MASK;
        const number = key - Clutter.KEY_1;
        if (key === Clutter.KEY_Escape) {
            if (this._mode) {
                this._endTalk();
                this._entry.set_text('');
                this._setMode(null);
            } else {
                this.close();
            }
        } else if (control && number >= 0 && number < MODES.length) {
            this._endTalk();
            this._setMode(MODES[number].id);
        } else if (key === Clutter.KEY_Return || key === Clutter.KEY_KP_Enter) {
            if (this._mode === 'ask')
                this._ask(this._entry.get_text().trim());
            else
                this._run();
        } else if (key === Clutter.KEY_Tab && this._mode !== 'ask') {
            this._ask(this._entry.get_text().trim());
        } else if (key === Clutter.KEY_Down && this._mode !== 'ask') {
            this._select(this._selected + 1);
        } else if (key === Clutter.KEY_Up && this._mode !== 'ask') {
            this._select(this._selected - 1);
        } else {
            return Clutter.EVENT_PROPAGATE;
        }
        return Clutter.EVENT_STOP;
    }

    // --- asking Claude -------------------------------------------------------------------------

    _ask(question) {
        if (!question || this._waiting)
            return;
        if (this._mode !== 'ask') {
            this._items = [];
            this._rows = [];
            this._list.destroy_all_children();
            this._list.add_style_class_name('mm-spot-talk');
            this._setModeToAsk();
        }
        this._entry.set_text('');
        const label = (style, text) => {
            const it = new St.Label({style_class: style, text, width: WIDTH - 2 * INSET - 40});
            it.clutter_text.set({line_wrap: true, line_wrap_mode: Pango.WrapMode.WORD_CHAR, ellipsize: Pango.EllipsizeMode.NONE});
            this._list.add_child(it);
            return it;
        };
        label('mm-spot-question', question);
        this._answer = label('mm-spot-answer', 'Thinking…');
        this._waiting = true;
        this._fitTalk();
        const say = text => {
            if (!this.actor)
                return;
            this._answer.text = text;
            this._fitTalk();
        };
        this._talk ??= new Conversation({
            onText: text => this._say(text),
            onDone: () => (this._waiting = false),
            onError: text => {
                this._waiting = false;
                this._endTalk();
                this._say(text);
            },
        });
        this._say = say;
        this._talk?.ask(question);
    }

    _setModeToAsk() {
        this._lookup?.cancel();
        this._mode = 'ask';
        this._modeButtons.forEach(button => (button.checked = false));
        this._entry.hint_text = 'Ask a follow-up';
    }

    _endTalk() {
        this._talk?.close();
        this._talk = null;
        this._waiting = false;
    }

    _fitTalk() {
        const [, height] = this._list.get_preferred_height(WIDTH - 2 * INSET);
        this._resize(height);
        const bar = this._scroll.vadjustment;
        GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            if (this.actor)
                bar.value = bar.upper - bar.page_size;
            return GLib.SOURCE_REMOVE;
        });
    }
}
