// Touchpad gestures, with the same fingers as on a Mac:
//   three fingers up      Mission Control, following the fingers      (down again closes it)
//   three fingers down    the windows of the app in front
//   three fingers aside   the next desktop, also inside Mission Control
//   pinch / spread        Apps / the plain desktop
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {SwipeTracker} from 'resource:///org/gnome/shell/ui/swipeTracker.js';
import {touchpad} from './overlay.js';

const {OVERVIEW, NORMAL} = Shell.ActionMode;
const PINCH = {in: 0.78, out: 1.3, fingers: 3};

export class Gestures {
    /** apps(): opens the Apps panel, or is null while that is switched off. */
    constructor(missionControl, showDesktop, apps) {
        this._mission = missionControl;
        this._showDesktop = showDesktop;
        this._apps = apps;
    }

    enable() {
        // GNOME's own swipe draws its overview itself, so it has to be off.
        this._gnomes = Main.overview._swipeTracker;
        this._gnomes.enabled = false;

        const options = {allowDrag: false, allowScroll: false, phase: Clutter.EventPhase.CAPTURE};
        const up = new SwipeTracker(global.stage, Clutter.Orientation.VERTICAL, NORMAL | OVERVIEW,
            {...options, name: 'Mac Motion up and down'});
        // Up is up on a Mac, whichever way scrolling goes.
        up._touchpadGesture._touchpadSettings = {get_boolean: () => true};
        up.connect('begin', (_t, monitor) => this._begin(monitor));
        up.connect('update', (_t, v) => this._update(v));
        up.connect('end', (_t, _duration, v) => this._end(this._landing(v)));

        const aside = new SwipeTracker(global.stage, Clutter.Orientation.HORIZONTAL, OVERVIEW,
            {...options, name: 'Mac Motion aside'});
        aside.connect('begin', (_t, monitor) => {
            const {n_workspaces: count} = global.workspace_manager;
            const mission = this._mission;
            if (!mission.isOpen || mission.app || count < 2)
                return;
            this._watchSpeed(mission.slide);
            aside.confirmSwipe(Main.layoutManager.monitors[monitor].width, [...Array(count).keys()], mission.slide, mission.active);
        });
        aside.connect('update', (_t, v) => this._mission.slideTo(this._watchSpeed(v)));
        aside.connect('end', (_t, _duration, v) => this._mission.endSlide(this._landing(v), this._speed));
        this._trackers = [up, aside];

        touchpad.handler = event => this._pinch(event);
        global.stage.connectObject('event::touchpad', (_s, event) => this._pinch(event), this);
    }

    disable() {
        global.stage.disconnectObject(this);
        touchpad.handler = null;
        this._trackers.forEach(t => {
            t.enabled = false;
            t.destroy();
        });
        global.stage.remove_action_by_name('Mac Motion up and down');
        global.stage.remove_action_by_name('Mac Motion aside');
        this._trackers = null;
        this._gnomes.enabled = true;
    }

    _watchSpeed(v) {
        const now = GLib.get_monotonic_time() / 1e6;
        const dt = now - (this._at ?? now);
        this._speed = dt > 0 && dt < 0.1 ? (v - this._v) / dt : 0;
        [this._at, this._v] = [now, v];
        return v;
    }

    /** GNOME still counts the speed from before a pause. Fingers that rested first just let go. */
    _landing(v) {
        if (GLib.get_monotonic_time() / 1e6 - this._at < 0.12)
            return v;
        this._speed = 0;
        return Math.round(this._v);
    }

    // Progress runs from -1 (one app's windows) over 0 (the desktop) to 1 (Mission Control).

    _begin(monitor) {
        const mission = this._mission;
        this._front = mission.app ?? Shell.WindowTracker.get_default().focus_app;
        const side = mission.actor ? (mission.app ? -1 : 1) : 0;
        const at = side * mission.shownPart;
        const points = mission.isOpen ? [Math.min(side, 0), Math.max(side, 0)] : [-1, 0, 1];
        this._watchSpeed(at);
        this._trackers[0].confirmSwipe(Main.layoutManager.monitors[monitor].height, points, at, mission.isOpen ? side : 0);
    }

    _update(v) {
        const mission = this._mission;
        this._watchSpeed(v);
        const app = v < 0 ? this._front : null;
        if (v === 0 ? !mission.actor : v < 0 && !app?.get_windows().length)
            return;
        if (v !== 0 && (!mission.isOpen || mission.app !== app))
            mission.open({app, follow: true});
        mission.follow(Math.abs(v));
    }

    _end(v) {
        const mission = this._mission;
        if (!mission.actor)
            return;
        const side = mission.app ? -1 : 1;
        mission.end(v === side, this._speed * side);
    }

    _pinch(event) {
        if (event.type() !== Clutter.EventType.TOUCHPAD_PINCH ||
            event.get_touchpad_gesture_finger_count() < PINCH.fingers)
            return Clutter.EVENT_PROPAGATE;
        if (event.get_gesture_phase() === Clutter.TouchpadGesturePhase.BEGIN)
            this._pinched = false;
        this.pinchTo(event.get_gesture_pinch_scale());
        return Clutter.EVENT_STOP;
    }

    /** scale: how far apart the fingers are, compared with where they started. */
    pinchTo(scale) {
        const apps = this._apps();
        if (this._pinched || (scale > PINCH.in && scale < PINCH.out))
            return;
        this._pinched = true;
        const spread = scale >= PINCH.out;
        if (this._showDesktop.isOpen)
            this._showDesktop.close();
        else if (this._mission.isOpen)
            this._mission.close();
        else if (apps?.isOpen)
            spread && apps.close();
        else if (spread)
            this._showDesktop.open();
        else
            apps?.open();
    }
}
