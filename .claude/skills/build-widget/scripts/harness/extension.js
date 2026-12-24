// Runs inside the throwaway session of preview.sh: waits for the widgets, checks them, takes the pictures.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

const env = name => GLib.getenv(name);
const say = text => console.log(`PREVIEW ${text}`);
const sleep = ms => new Promise(done => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => (done(), GLib.SOURCE_REMOVE)));

async function picture(name) {
    const file = Gio.File.new_for_path(`${env('OUT')}/${name}`);
    const stream = file.replace(null, false, Gio.FileCreateFlags.NONE, null);
    const {width, height} = Main.layoutManager.primaryMonitor;
    const top = Main.panel.height;
    await new Promise((done, failed) => new Shell.Screenshot().screenshot_area(0, top, width, height - top, stream, (s, result) => {
        try {
            s.screenshot_area_finish(result);
            done();
        } catch (e) {
            failed(e);
        }
    }));
    stream.close(null);
    say(`picture ${file.get_path()}`);
}

/** What doesn't fit: parts that reach outside the widget, and, on their own, texts that end in "…". */
function misfits(card) {
    const found = new Set(), cut = new Set(), {root, fullWidth, fullHeight} = card._plate.kit;
    const [left, top] = card._plate.actor.get_transformed_position();
    const look = actor => {
        if (!actor.visible)
            return;
        if (actor instanceof St.Label && actor.text.trim() && actor.clutter_text.get_layout().is_ellipsized())
            cut.add(`"${actor.text}"`);
        const [x, y] = actor.get_transformed_position();
        const [w, h] = actor.get_transformed_size();
        const over = Math.max(left - x, top - y, x + w - left - fullWidth, y + h - top - fullHeight);
        if (over > 1 && w > 0 && h > 0)
            found.add(`${actor instanceof St.Label ? `"${actor.text}"` : actor.constructor.name.replace(/^St_?/, '')} reaches ${Math.round(over)}px outside the widget`);
        if (!(actor instanceof St.Label))
            actor.get_children().forEach(look);
    };
    root.get_children().forEach(look);
    const content = root.get_children().filter(c => c.visible).reduce((sum, c) => sum + c.get_preferred_height(root.width)[1], 0);
    if (content > root.height + 1)
        found.add(`needs ${Math.round(content)}px of height, there are ${root.height}`);
    return {found: [...found], cut: [...cut]};
}

export default class Preview extends Extension {
    enable() {
        this._run().catch(e => say(`FAILED ${e.message}\n${e.stack}`)).finally(() => global.context.terminate());
    }

    disable() {}

    async _run() {
        Main.overview.hide();
        const mac = () => Main.extensionManager.lookup('mac-motion@macmodubuntu')?.stateObj?.widgets;
        for (let i = 0; i < 100 && !mac()?.cards.length; i++)
            await sleep(250);
        const widgets = mac();
        if (!widgets?.cards.length)
            throw new Error('No widget appeared within 25 seconds. That is this session, not the widget: a widget that cannot be read says so on its plate.');
        const glass = Main.extensionManager.lookup('blur-my-shell@aunetx')?.stateObj;
        const saver = on => {           // the glass goes solid in Power Saver, whatever this computer is in now
            glass._power_profile_monitor = {power_saver_enabled: on};
            glass._update_power_saver();
        };
        if (glass?._update_power_saver)
            saver(false);
        await sleep(1000 * Number(env('WAIT')));
        const sizes = new Set();
        for (const card of widgets.cards) {
            const {size} = card.data;
            if (sizes.has(size))
                continue;
            sizes.add(size);
            const {found, cut} = card._plate.failed ? {found: ['stopped by a mistake, see below'], cut: []} : misfits(card);
                        say(`${found.length ? 'PROBLEM' : 'ok'} ${size}${found.length ? `: ${found.join('; ')}` : ''}`);
            if (cut.length)
                say(`note ${size}: ends in "…": ${cut.join(', ')}`);
        }
        await picture(`${env('NAME')}-glass.png`);
        if (env('CLICK')) {
            for (const card of [...widgets.cards])
                card._plate.kit.clicked?.();
            await sleep(1500);
            await picture(`${env('NAME')}-clicked.png`);
        }
        if (glass?._update_power_saver) {
            saver(true);
            await sleep(500);
            await picture(`${env('NAME')}-solid.png`);
        }
        // Does everything end when the widget goes? Its kit says what is still registered.
        const kits = widgets.cards.map(card => card._plate.kit);
        kits.filter(kit => !kit.removed).forEach(kit => (kit._before = kit._cleanup.size));
        Main.extensionManager.lookup('mac-motion@macmodubuntu').stateObj._settings.set_boolean('widgets', false);
        await sleep(400);
        const left = kits.filter(kit => !kit.removed || kit._cleanup.size);
        say(left.length ? 'PROBLEM something keeps running after the widget is removed' : 'ok ends cleanly');
        await sleep(1200);          // a forgotten timer or signal would touch a removed widget now
        say('done');
    }
}
