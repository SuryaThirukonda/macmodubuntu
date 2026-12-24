// What the search panel can find: apps, settings, commands, files, sums, and copied text.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as SystemActions from 'resource:///org/gnome/shell/misc/systemActions.js';

/** 0 = no match; higher is better. Whole-word starts beat matches in the middle. */
export function score(name, query) {
    const text = name.toLowerCase();
    if (text === query)
        return 100;
    if (text.startsWith(query))
        return 80;
    const words = text.split(/[\s\-_.]+/);
    if (words.some(word => word.startsWith(query)))
        return 60;
    if (words.map(word => word[0]).join('').startsWith(query))
        return 50;
    return query.length > 2 && text.includes(query) ? 30 : 0;
}

export function ranked(items, query, limit) {
    return items.map(item => [score(item.title, query), item])
        .filter(([points]) => points > 0)
        .sort((a, b) => b[0] - a[0] || a[1].title.localeCompare(b[1].title))
        .slice(0, limit)
        .map(([, item]) => item);
}

// --- apps and settings -------------------------------------------------------------------------

export function apps() {
    const system = Shell.AppSystem.get_default();
    const usage = Shell.AppUsage.get_default();
    return system.get_installed()
        .filter(info => info.should_show())
        .map(info => system.lookup_app(info.get_id()))
        .filter(app => app)
        .sort((a, b) => usage.compare(a.id, b.id) || a.get_name().localeCompare(b.get_name()))
        .map(app => ({title: app.get_name(), kind: 'App', texture: size => app.create_icon_texture(size), run: () => app.activate()}));
}

export function settingsPages() {
    return Gio.AppInfo.get_all()
        .filter(info => /^gnome-.+-panel\.desktop$/.test(info.get_id() ?? ''))
        .map(info => ({title: info.get_name(), kind: 'Settings', gicon: info.get_icon(),
            run: () => info.launch([], global.create_app_launch_context(0, -1))}));
}

// --- commands ----------------------------------------------------------------------------------

export function commands(extra) {
    const look = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
    const alerts = new Gio.Settings({schema_id: 'org.gnome.desktop.notifications'});
    const color = new Gio.Settings({schema_id: 'org.gnome.settings-daemon.plugins.color'});
    const flip = (settings, key) => () => settings.set_boolean(key, !settings.get_boolean(key));
    const own = [
        ['Toggle Dark Mode', 'dark-mode-symbolic', () => look.set_string('color-scheme',
            look.get_string('color-scheme') === 'prefer-dark' ? 'default' : 'prefer-dark')],
        ['Toggle Do Not Disturb', 'notifications-disabled-symbolic', flip(alerts, 'show-banners')],
        ['Toggle Night Light', 'night-light-symbolic', flip(color, 'night-light-enabled')],
        ...extra,
    ].map(([title, icon, run]) => ({title, icon, kind: 'Action', run}));
    const system = SystemActions.getDefault();
    system.forceUpdate();
    const builtIn = [...system._actions].filter(([, action]) => action.available).map(([id]) => ({
        title: system.getName(id), icon: system.getIconName(id), kind: 'Action', run: () => system.activateAction(id),
    }));
    return [...own, ...builtIn];
}

// --- files -------------------------------------------------------------------------------------

/** Runs a command and resolves to what it printed, or to nothing if it fails or is cancelled. */
function output(argv, cancellable) {
    return new Promise(resolve => {
        let process;
        try {
            process = Gio.Subprocess.new(argv, Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
        } catch {
            resolve('');
            return;
        }
        process.communicate_utf8_async(null, cancellable, (p, result) => {
            try {
                resolve(p.communicate_utf8_finish(result)[1] ?? '');
            } catch {
                p.force_exit();
                resolve('');
            }
        });
    });
}

/** Asks GNOME's own file index. Resolves to an empty list when the index is off. */
export async function files(query, limit, cancellable) {
    // The query goes into a SPARQL string, so anything that could end that string is dropped.
    const wanted = query.toLowerCase().replace(/["'\\\n\r{}]/g, '');
    if (wanted.length < 2)
        return [];
    const text = await output(['tinysparql', 'query', '--dbus-service=org.freedesktop.LocalSearch3', '-q',
        `SELECT ?url { GRAPH tracker:FileSystem {
            ?f a nfo:FileDataObject ; nfo:fileName ?name ; nie:url ?url ; nfo:fileLastModified ?when .
            FILTER(CONTAINS(LCASE(?name), "${wanted}") && !CONTAINS(?url, "/node_modules/") && !CONTAINS(?url, "/.")) } }
            ORDER BY DESC(?when) LIMIT ${limit}`], cancellable);
    const found = text.split('\n').map(line => line.trim()).filter(line => line.startsWith('file://'));
    const home = GLib.get_home_dir();
    return found.map(url => {
        const file = Gio.File.new_for_uri(url);
        const title = file.get_basename();
        const folder = file.get_parent()?.get_path() ?? '';
        const [type] = Gio.content_type_guess(title, null);
        const isFolder = GLib.file_test(file.get_path() ?? '', GLib.FileTest.IS_DIR);
        return {title, kind: isFolder ? 'Folder' : 'File', note: folder.replace(home, 'Home').replaceAll('/', ' › '),
            gicon: Gio.content_type_get_icon(isFolder ? 'inode/directory' : type),
            run: () => Gio.AppInfo.launch_default_for_uri(url, global.create_app_launch_context(0, -1))};
    });
}

// --- sums and units ----------------------------------------------------------------------------

const UNITS = {
    mm: ['length', 0.001], cm: ['length', 0.01], m: ['length', 1], km: ['length', 1000],
    in: ['length', 0.0254], ft: ['length', 0.3048], yd: ['length', 0.9144], mi: ['length', 1609.344],
    g: ['weight', 0.001], kg: ['weight', 1], oz: ['weight', 0.028349523125], lb: ['weight', 0.45359237], lbs: ['weight', 0.45359237],
    ml: ['volume', 0.001], l: ['volume', 1], cup: ['volume', 0.2365882365], gal: ['volume', 3.785411784],
};
const neat = n => Number(n.toPrecision(10)).toLocaleString('en-US', {maximumFractionDigits: Math.abs(n) < 1 ? 6 : 3});

/** A calculator that only understands numbers, + - * / ^ % and brackets. */
function calculate(text) {
    const tokens = text.match(/\d+\.?\d*|\.\d+|[-+*/^%()]/g);
    if (!tokens || tokens.join('') !== text.replace(/\s/g, ''))
        return NaN;
    let at = 0;
    const factor = () => {
        const token = tokens[at++];
        if (token === '-')
            return -factor();
        if (token === '(') {
            const value = sum();
            return tokens[at++] === ')' ? value : NaN;
        }
        return Number(token);
    };
    const power = () => {
        let base = factor();
        while (tokens[at] === '%') {
            at++;
            base /= 100;
        }
        if (tokens[at] !== '^')
            return base;
        at++;
        return base ** power();
    };
    const product = () => {
        let value = power();
        while (tokens[at] === '*' || tokens[at] === '/')
            value = tokens[at++] === '*' ? value * power() : value / power();
        return value;
    };
    const sum = () => {
        let value = product();
        while (tokens[at] === '+' || tokens[at] === '-')
            value = tokens[at++] === '+' ? value + product() : value - product();
        return value;
    };
    const value = sum();
    return at === tokens.length ? value : NaN;
}

export function answer(query) {
    const text = query.replaceAll('×', '*').replaceAll('÷', '/').replace(/(\d),(?=\d{3}\b)/g, '$1');
    const heat = text.match(/^(-?[\d.]+)\s*°?([cf])\s+(?:in|to)\s+°?([cf])$/i);
    if (heat && heat[2].toLowerCase() !== heat[3].toLowerCase()) {
        const n = Number(heat[1]);
        const toF = heat[3].toLowerCase() === 'f';
        return `${neat(toF ? n * 9 / 5 + 32 : (n - 32) * 5 / 9)} °${toF ? 'F' : 'C'}`;
    }
    const units = text.match(/^([\d.]+)\s*([a-z]+)\s+(?:in|to)\s+([a-z]+)$/i);
    if (units) {
        const [from, to] = [UNITS[units[2].toLowerCase()], UNITS[units[3].toLowerCase()]];
        return from && to && from[0] === to[0] ? `${neat(units[1] * from[1] / to[1])} ${units[3].toLowerCase()}` : null;
    }
    if (!/\d\s*[-+*/^%]/.test(text))
        return null;
    const value = calculate(text);
    return Number.isFinite(value) ? neat(value) : null;
}

// --- copied text -------------------------------------------------------------------------------

/** Remembers copied text until you log out. It stays in memory and is never written to disk. */
export class ClipboardHistory {
    constructor() {
        this.items = [];
        this._selection = global.display.get_selection();
        this._id = this._selection.connect('owner-changed', (_s, type) => {
            if (type === Meta.SelectionType.SELECTION_CLIPBOARD)
                this._remember();
        });
    }

    _remember() {
        // Password managers mark what they copy; leave those out.
        if (this._selection.get_mimetypes(Meta.SelectionType.SELECTION_CLIPBOARD).includes('x-kde-passwordManagerHint'))
            return;
        St.Clipboard.get_default().get_text(St.ClipboardType.CLIPBOARD, (_c, text) => {
            if (!text?.trim())
                return;
            this.items = [{text, time: GLib.DateTime.new_now_local()}, ...this.items.filter(i => i.text !== text)].slice(0, 50);
        });
    }

    results() {
        return this.items.map(({text, time}) => ({
            title: text.trim().replace(/\s+/g, ' ').slice(0, 90), icon: 'edit-paste-symbolic', kind: 'Copied',
            note: `Copied at ${time.format('%-l:%M %p').trim()}`,
            run: () => St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, text),
        }));
    }

    destroy() {
        this._selection.disconnect(this._id);
        this.items = [];
    }
}
