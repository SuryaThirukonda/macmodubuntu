// Shared base for the full-screen layers (Mission Control, Apps, notification center):
// one modal layer at a time, closed with Escape or by clicking empty space.
import Clutter from 'gi://Clutter';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

// Blur my Shell draws its glass behind anything carrying this class.
export const GLASS = 'bms-popup-blur-target mm-glass';
// For every piece of glass that moves, Blur my Shell looks through all that is in the same layer for running
// animations, in every frame. It leaves that out in a layer that says it has the name of this GNOME menu. Springs
// are nothing it could find. The layer must only say so: under the real name, themes paint and pad it like that menu.
const NO_SEARCH = 'datemenu-popover';
const has = St.Widget.prototype.has_style_class_name;

/** Set by the gestures: what to do with touchpad movements over a layer that has the input. */
export const touchpad = {handler: null};

let inFront = null;             // the layer that is open now; opening another closes it

export class Overlay {
    constructor() {
        this.isOpen = false;
        this.actor = null;
        this._grab = null;
    }

    toggle() {
        if (this.isOpen)
            this.close();
        else
            this.open();
    }

    /** Creates the layer above `below` (or on top of everything), on the main display or `area`, and
     *  takes the input, unless it is made ahead of time. */
    _createLayer(below = null, area = Main.layoutManager.primaryMonitor, ahead = false) {
        const monitor = this._monitor = area;
        this.actor = new St.Widget({
            visible: !ahead,
            reactive: true,
            can_focus: true,
            x: monitor.x, y: monitor.y, width: monitor.width, height: monitor.height,
        });
        this.actor.has_style_class_name = name => name === NO_SEARCH || has.call(this.actor, name);
        if (below)
            Main.uiGroup.insert_child_above(this.actor, below);
        else
            Main.uiGroup.add_child(this.actor);
        this.actor.connect('button-press-event', (_a, event) => {
            const clicked = global.stage.get_event_actor(event);
            if (clicked !== this.actor && this.actor.contains(clicked))
                return Clutter.EVENT_PROPAGATE;
            this.close();
            return Clutter.EVENT_STOP;
        });
        this.actor.connect('event::touchpad', (_a, event) => touchpad.handler?.(event) ?? Clutter.EVENT_PROPAGATE);
        this.actor.connect('key-press-event', (_a, event) => {
            if (event.get_key_symbol() !== Clutter.KEY_Escape)
                return Clutter.EVENT_PROPAGATE;
            this.close();
            return Clutter.EVENT_STOP;
        });
        if (!ahead)
            this._takeInput();
    }

    _takeInput(actionMode = Shell.ActionMode.POPUP, holder = this.actor) {
        if (inFront !== this)
            inFront?.close();
        inFront = this;
        Shell.util_set_hidden_from_pick(this.actor, false);
        if (!this._grab)
            this._grab = Main.pushModal(holder, {actionMode});
    }

    _releaseInput() {
        if (this._grab)
            Main.popModal(this._grab);
        this._grab = null;
        if (inFront === this)
            inFront = null;
        // While it moves out, clicks already go to what is behind it.
        if (this.actor)
            Shell.util_set_hidden_from_pick(this.actor, true);
    }

    _destroyLayer() {
        this._releaseInput();
        this.actor?.destroy();
        this.actor = null;
        this.isOpen = false;
    }
}
