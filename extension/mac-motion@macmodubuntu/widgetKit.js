// What a widget builds itself with. Every widget gets its own Kit; whatever it starts through the kit (timers,
// signals, downloads) stops when the widget goes away, and a mistake in a widget only takes that widget down.
import Cairo from 'cairo';
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import Soup from 'gi://Soup?version=3.0';
import St from 'gi://St';
import {MprisSource} from 'resource:///org/gnome/shell/ui/mpris.js';
import {Events} from './events.js';

const UNIT = 166;
export const GAP = 12;
export const PADDING = 16;
export const SIZES = {small: [UNIT, UNIT], medium: [2 * UNIT + GAP, UNIT], large: [2 * UNIT + GAP, 2 * UNIT + GAP]};

/** Apple's colours for dark surfaces, as Cairo wants them. */
export const COLORS = {
    white: [1, 1, 1], gray: [0.56, 0.56, 0.58], red: [1, 0.27, 0.23], orange: [1, 0.62, 0.04], yellow: [1, 0.84, 0.04],
    green: [0.19, 0.82, 0.35], mint: [0.39, 0.90, 0.89], teal: [0.25, 0.78, 0.88], blue: [0.04, 0.52, 1],
    indigo: [0.37, 0.36, 0.90], purple: [0.75, 0.35, 0.95], pink: [1, 0.22, 0.37],
};

let session = null, media = null;

/** An analogue clock face that fills w x h. */
export function drawFace(cr, w, h, time, {seconds = true} = {}) {
    const r = Math.min(w, h) / 2;
    cr.save();
    cr.translate(w / 2, h / 2);
    cr.setSourceRGBA(1, 1, 1, 0.95);
    cr.arc(0, 0, r, 0, 2 * Math.PI);
    cr.fill();
    cr.setLineCap(Cairo.LineCap.ROUND);
    const k = r / 67;                       // the strokes are drawn for a face of 134
    const hand = (turn, length, width, rgb) => {
        cr.setSourceRGB(...rgb);
        cr.setLineWidth(width * k);
        cr.moveTo(0, 0);
        cr.lineTo(Math.sin(turn * 2 * Math.PI) * length, -Math.cos(turn * 2 * Math.PI) * length);
        cr.stroke();
    };
    cr.setSourceRGB(0.25, 0.25, 0.27);
    cr.setLineWidth(2 * k);
    for (let i = 0; i < 12; i++) {
        const [x, y] = [Math.sin(i * Math.PI / 6), -Math.cos(i * Math.PI / 6)];
        cr.moveTo(x * r * 0.88, y * r * 0.88);
        cr.lineTo(x * r * 0.78, y * r * 0.78);
        cr.stroke();
    }
    const minutes = time.get_minute() + (seconds ? time.get_second() / 60 : 0);
    hand((time.get_hour() % 12 + minutes / 60) / 12, r * 0.5, 5, [0.1, 0.1, 0.12]);
    hand(minutes / 60, r * 0.74, 4, [0.1, 0.1, 0.12]);
    if (seconds)
        hand(time.get_second() / 60, r * 0.78, 1.5, [1, 0.58, 0]);
    cr.restore();
}

/** The values a widget's options start with, with the saved ones on top. */
export const withDefaults = (kind, saved = {}) =>
    ({...Object.fromEntries((kind.options ?? []).map(o => [o.key, o.value ?? null])), ...saved});

export class Kit {
    /** calls: {setOption(key, value), edit(), failed(error)} */
    constructor(kind, size, saved, calls) {
        this.size = size;
        [this.fullWidth, this.fullHeight] = SIZES[size];
        const padding = kind.fill ? 0 : PADDING;
        this.width = this.fullWidth - 2 * padding;
        this.height = this.fullHeight - 2 * padding;
        this.options = withDefaults(kind, saved);
        this.colors = COLORS;
        this.root = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL, x: padding, y: padding, width: this.width, height: this.height,
        });
        this._calls = calls;
        this._cleanup = new Set();
        this._cancel = new Gio.Cancellable();
        this.clicked = null;
        this.removed = false;
    }

    /** Ends everything the widget started. */
    remove() {
        this.removed = true;
        this._cancel.cancel();
        [...this._cleanup].forEach(fn => fn());
        this._cleanup.clear();
    }

    /** Runs a piece of the widget; an error in it is reported and stops the widget. */
    run(fn, ...args) {
        const failed = e => {
            if (!this.removed)
                this._calls.failed(e);
        };
        try {
            const result = fn(...args);
            if (result instanceof Promise)
                return result.catch(failed);
            return result;
        } catch (e) {
            failed(e);
            return undefined;
        }
    }

    // --- layout -------------------------------------------------------------------------------------

    /** Puts things into the widget, one below the other. */
    add(...children) {
        children.filter(Boolean).forEach(child => this.root.add_child(child));
        return children[0];
    }

    /** look.items: where the parts sit in the row's height: 'start', 'center' (as usual) or 'end'. */
    row(children = [], look = {}) {
        return this._box(Clutter.Orientation.HORIZONTAL, children, look);
    }

    column(children = [], look = {}) {
        return this._box(Clutter.Orientation.VERTICAL, children, look);
    }

    _box(orientation, children, {spacing = 0, grow = false, align = null, items = 'center', style = ''}) {
        const box = new St.BoxLayout({orientation, style: `spacing: ${spacing}px; ${style}`});
        const across = orientation === Clutter.Orientation.VERTICAL;
        if (grow)
            box.set({x_expand: true, y_expand: true});
        if (align)
            box[across ? 'x_align' : 'y_align'] = ALIGN[align];
        children.filter(Boolean).forEach(child => {
            if (!across)
                child.y_align = ALIGN[items];
            box.add_child(child);
        });
        return box;
    }

    /** Puts things on top of each other, centred: an icon in the middle of a ring. */
    stack(children) {
        const stack = new St.Widget({layout_manager: new Clutter.BinLayout()});
        children.filter(Boolean).forEach(child => {
            child.set({x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.CENTER, x_expand: true, y_expand: true});
            stack.add_child(child);
        });
        return stack;
    }

    /** Takes up the room that is left, pushing what follows to the end. */
    space() {
        return new St.Widget({x_expand: true, y_expand: true});
    }

    /** kind: 'number' 'big' 'title' 'body' 'note' 'small' 'heading'. `lines`: how many it may take (1). */
    label(text = '', kind = 'body', {lines = 1, align = 'start', color = null, grow = false, style = ''} = {}) {
        const label = new St.Label({
            text: `${text}`, style_class: `mm-w-${kind}`, x_align: ALIGN[align], x_expand: grow,
            style: `${color ? `color: ${css(color)};` : ''} ${style}`,
        });
        label.clutter_text.set({
            ellipsize: Pango.EllipsizeMode.END, line_wrap: lines > 1, line_wrap_mode: Pango.WrapMode.WORD_CHAR,
            line_alignment: PANGO_ALIGN[align],
        });
        if (lines > 1) {
            // The text is cut off at the height of so many lines, which is only known once it has its font.
            label.connect('style-changed', () => {
                const layout = label.clutter_text.create_pango_layout('Ag');
                layout.set_font_description(label.get_theme_node().get_font());
                const limit = `max-height: ${layout.get_pixel_size()[1] * lines}px;`;
                if (!label.style.includes(limit))
                    label.style = `${label.style.replace(/max-height: \d+px;/, '')}${limit}`;
            });
        }
        return label;
    }

    /** `what`: an icon name, or an icon from the system. */
    icon(what, size = 16, {color = 'white'} = {}) {
        const icon = new St.Icon({icon_size: size, style: `color: ${css(color)};`});
        icon[typeof what === 'string' ? 'icon_name' : 'gicon'] = what;
        return icon;
    }

    /** A round button with an icon. */
    button(iconName, fn, {size = 32, icon = 18} = {}) {
        const button = new St.Button({
            style_class: 'mm-w-button', width: size, height: size, style: `border-radius: ${size / 2}px;`,
            child: new St.Icon({icon_name: iconName, icon_size: icon}),
        });
        button.connect('clicked', () => this.run(fn));
        return button;
    }

    /** A picture from a file or file:// address, cropped to fill the space. */
    image(where, width, height, {radius = 10} = {}) {
        const image = new St.Widget({width, height});
        image.setImage = path => {
            const uri = !path ? null : path.startsWith('/') ? Gio.File.new_for_path(path).get_uri() : path;
            image.style = `border-radius: ${radius}px; background-size: cover; ${uri?.startsWith('file:')
                ? `background-image: url("${uri.replaceAll('"', '%22')}");` : 'background-color: rgba(255,255,255,0.12);'}`;
        };
        image.setImage(where);
        return image;
    }

    /** A drawing. draw(cr, width, height) runs now and after every redraw(). */
    canvas(width, height, draw) {
        const area = new St.DrawingArea({width, height});
        area.connect('repaint', () => {
            const cr = area.get_context();
            const [w, h] = area.get_surface_size();
            this.run(draw, cr, w, h);
            cr.$dispose();
        });
        area.redraw = () => area.queue_repaint();
        return area;
    }

    /** For canvas(): a ring filled from the top to `value` (0 to 1). */
    ring(cr, x, y, radius, thickness, value, color) {
        const rgb = COLORS[color] ?? color;
        cr.setLineWidth(thickness);
        cr.setLineCap(Cairo.LineCap.ROUND);
        cr.setSourceRGBA(...rgb, 0.22);
        cr.arc(x, y, radius, 0, 2 * Math.PI);
        cr.stroke();
        const part = Math.min(1, Math.max(0, value || 0));
        if (part > 0) {
            cr.setSourceRGB(...rgb);
            cr.arc(x, y, radius, -Math.PI / 2, -Math.PI / 2 + part * 2 * Math.PI);
            cr.stroke();
        }
    }

    face(cr, w, h, time, look) {
        drawFace(cr, w, h, time, look);
    }

    // --- time, signals, clicks ----------------------------------------------------------------------

    /** Runs fn now and then again every so many seconds. Up to a minute, it runs on the clock's own beat. */
    every(seconds, fn) {
        let id = 0;
        const next = () => {
            const wait = seconds > 60 ? seconds * 1000
                : seconds * 1000 - (GLib.get_real_time() / 1000) % (seconds * 1000) + 5;
            id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, Math.max(20, Math.round(wait)), () => {
                id = 0;
                next();
                this.run(fn);
                return GLib.SOURCE_REMOVE;
            });
        };
        this.onRemove(() => id && GLib.source_remove(id));
        this.run(fn);
        if (!this.removed)
            next();
    }

    connect(object, signal, fn) {
        const id = object.connect(signal, (...args) => this.run(fn, ...args));
        this.onRemove(() => object.disconnect(id));
    }

    onRemove(fn) {
        this._cleanup.add(fn);
    }

    /** What a click on the widget does. */
    click(fn) {
        this.clicked = () => this.run(fn);
    }

    /** Opens an app ('org.gnome.Calendar.desktop'), a file, a folder or a web page. */
    open(what) {
        if (what.endsWith('.desktop')) {
            Shell.AppSystem.get_default().lookup_app(what)?.activate();
            return;
        }
        const uri = what.includes('://') ? what : Gio.File.new_for_path(this.path(what)).get_uri();
        Gio.AppInfo.launch_default_for_uri(uri, global.create_app_launch_context(0, -1));
    }

    // --- options ------------------------------------------------------------------------------------

    /** Saves a value and builds the widget anew with it. */
    setOption(key, value) {
        this._calls.setOption(key, value);
    }

    /** Opens the widget's options. */
    edit() {
        this._calls.edit();
    }

    // --- information --------------------------------------------------------------------------------

    /** The time now, here or in a city from a 'city' option. */
    now(city = null) {
        const zone = city?.timezone && GLib.TimeZone.new_identifier(city.timezone);
        return zone ? GLib.DateTime.new_now(zone) : GLib.DateTime.new_now_local();
    }

    /** '~/Pictures' as a full path. */
    path(text) {
        return text.replace(/^~(?=\/|$)/, GLib.get_home_dir());
    }

    /** The text in a file, or null. */
    async read(path) {
        try {
            const [bytes] = await this._later(Gio.File.new_for_path(this.path(path)), 'load_contents');
            return new TextDecoder().decode(bytes);
        } catch {
            return null;
        }
    }

    /** What a command prints, or null if it fails: await kit.command(['uptime', '-p']). */
    async command(argv) {
        try {
            const process = Gio.Subprocess.new(argv, Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
            this._cancel.connect(() => process.force_exit());
            const [, text] = await this._later(process, 'communicate_utf8', null);
            return process.get_successful() ? text : null;
        } catch {
            return null;
        }
    }

    /** The text at a web address, or null when it can't be had. */
    async fetch(address) {
        try {
            session ??= new Soup.Session({user_agent: 'mac-motion-widget', timeout: 20});
            const message = Soup.Message.new('GET', address);
            const bytes = await this._later(session, 'send_and_read', message, GLib.PRIORITY_DEFAULT);
            return message.status_code === 200 ? new TextDecoder().decode(bytes.get_data()) : null;
        } catch {
            return null;
        }
    }

    /** The same, read as JSON. */
    async fetchJson(address) {
        try {
            return JSON.parse(await this.fetch(address));
        } catch {
            return null;
        }
    }

    /** Calls object.name_async() with the widget's own stop button. Never resolves once the widget is gone. */
    _later(object, name, ...args) {
        return new Promise((resolve, reject) => {
            object[`${name}_async`](...args, this._cancel, (source, result) => {
                try {
                    const value = source[`${name}_finish`](result);
                    if (!this.removed)
                        resolve(Array.isArray(value) && typeof value[0] === 'boolean' && name === 'load_contents' ? value.slice(1) : value);
                } catch (e) {
                    if (!this.removed)
                        reject(e);
                }
            });
        });
    }

    /** The calendars set up on this computer. */
    get events() {
        if (!this._events) {
            this._events = new Events();
            this._events.follow(this.root);
        }
        return this._events;
    }

    /** The music players that are running: kit.media.players. */
    get media() {
        media ??= new MprisSource();
        return media;
    }
}

const ALIGN = {
    start: Clutter.ActorAlign.START, center: Clutter.ActorAlign.CENTER, end: Clutter.ActorAlign.END, fill: Clutter.ActorAlign.FILL,
};
const PANGO_ALIGN = {start: Pango.Alignment.LEFT, center: Pango.Alignment.CENTER, end: Pango.Alignment.RIGHT, fill: Pango.Alignment.LEFT};
const css = color => {
    const rgb = COLORS[color] ?? color;
    return Array.isArray(rgb) ? `rgb(${rgb.map(v => Math.round(v * 255)).join(',')})` : rgb;
};
