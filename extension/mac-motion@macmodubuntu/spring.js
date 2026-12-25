// The motion engine. Everything here moves through a Spring or a Tween.
//
// A Spring is described like Apple's SwiftUI springs: `response` is roughly how long the
// movement takes in seconds, `damping` is how much it resists bouncing (1 = no bounce).
// Interrupting a spring keeps its current speed, so reversing mid-way never jerks.
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const LONGEST_STEP = 1 / 30;       // seconds of movement that one frame may show
const MEMORY = 0.1;                // seconds of finger movement that count for its speed

const slowDown = () => St.Settings.get().slow_down_factor;
const animationsEnabled = () => St.Settings.get().enable_animations;

export const lerp = (a, b, t) => a + (b - a) * t;
export const clamp01 = v => Math.min(1, Math.max(0, v));
export const smooth = v => { const t = clamp01(v); return t * t * (3 - 2 * t); };

/** Position and speed of a damped spring `t` seconds after leaving x0 at speed v0. */
export function springAt(x0, v0, target, response, damping, t) {
    const w = 2 * Math.PI / response;
    const d = x0 - target;
    if (damping >= 1) {
        const c = v0 + w * d;
        const e = Math.exp(-w * t);
        return [target + (d + c * t) * e, (c - w * (d + c * t)) * e];
    }
    const a = damping * w;
    const wd = w * Math.sqrt(1 - damping * damping);
    const c = (v0 + a * d) / wd;
    const e = Math.exp(-a * t);
    const cos = Math.cos(wd * t), sin = Math.sin(wd * t);
    return [
        target + e * (d * cos + c * sin),
        e * ((c * wd - a * d) * cos - (d * wd + a * c) * sin),
    ];
}

/** Calls onFrame(seconds) on every screen refresh until the timeline is stopped. After a frame that took
 *  long, such as the first one of a big panel, the movement goes on from where it was: it never skips a part. */
function runTimeline(onFrame) {
    const factor = slowDown();
    const timeline = new Clutter.Timeline({actor: Main.layoutManager.uiGroup, duration: 60000, repeat_count: -1});
    let before = 0, seconds = 0;
    timeline.connect('new-frame', () => {
        const now = timeline.get_elapsed_time();
        seconds += Math.min(Math.max(0, now - before) / 1000 / factor, LONGEST_STEP);
        before = now;
        onFrame(seconds);
    });
    timeline.start();
    return timeline;
}

/** How fast fingers move something. Touchpads report in bursts, so the last two reports alone can say a
 *  hundred times the real speed. This takes the last moments together, up to when it is asked. */
export class Pace {
    constructor() {
        this._notes = [];
    }

    note(value) {
        const now = GLib.get_monotonic_time() / 1e6;
        this._notes = this._recent(now);
        this._notes.push({now, value});
    }

    forget() {
        this._notes = [];
    }

    /** Per second; 0 when the fingers rested before they let go. */
    get speed() {
        const now = GLib.get_monotonic_time() / 1e6;
        const recent = this._recent(now);
        if (recent.length < 2)
            return 0;
        return (recent.at(-1).value - recent[0].value) / Math.max(now - recent[0].now, 0.03);
    }

    _recent(now) {
        return this._notes.filter(note => now - note.now < MEMORY);
    }
}

/** GNOME means to forget what fingers did before a pause, but keeps all of it when all of it is old. So
 *  letting go after a rest still threw things. Returns a function that undoes this. */
export function forgetPauses(swipeTracker) {
    const history = swipeTracker._history;
    const {trim} = history;
    history.trim = function (time) {
        trim.call(this, time);
        if (this._data.length && time - this._data.at(-1).time > MEMORY * 1000)
            this.reset();
    };
    return () => delete history.trim;
}

export class Spring {
    constructor({value = 0, response = 0.4, damping = 0.8, epsilon = 0.0008, onUpdate}) {
        Object.assign(this, {value, response, damping, epsilon, onUpdate});
        this.velocity = 0;
        this.target = value;
        this._timeline = null;
    }

    get running() {
        return this._timeline !== null;
    }

    /** velocity: the speed that fingers left it with. They can speed it up, but not throw it past the target. */
    to(target, {response = this.response, damping = this.damping, delay = 0, velocity, onDone} = {}) {
        this.stop();
        this.target = target;
        const x0 = this.value;
        const most = 2 * Math.PI / response * Math.abs(target - x0);
        const v0 = velocity === undefined ? this.velocity : Math.min(most, Math.max(-most, velocity));

        if (!animationsEnabled()) {
            this._finish(onDone);
            return;
        }

        const limit = delay + response * 6;
        this._timeline = runTimeline(elapsed => {
            const t = elapsed - delay;
            if (t <= 0)
                return;
            [this.value, this.velocity] = springAt(x0, v0, target, response, damping, t);
            const settled = Math.abs(this.value - target) < this.epsilon &&
                Math.abs(this.velocity) < this.epsilon * 25;
            if (settled || elapsed >= limit)
                this._finish(onDone);
            else
                this.onUpdate(this.value);
        });
    }

    set(value) {
        this.stop();
        this.velocity = 0;
        this.value = this.target = value;
        this.onUpdate(value);
    }

    stop() {
        this._timeline?.stop();
        this._timeline = null;
    }

    _finish(onDone) {
        this.stop();
        this.value = this.target;
        this.velocity = 0;
        this.onUpdate(this.value);
        onDone?.();
    }
}

/** A fixed-length movement, for effects that are timed instead of sprung (the genie). */
export class Tween {
    constructor(seconds, onUpdate, onDone) {
        if (!animationsEnabled()) {
            onUpdate(1);
            onDone?.();
            return;
        }
        this._timeline = runTimeline(t => {
            if (!this._timeline)
                return;
            onUpdate(clamp01(t / seconds));
            if (t >= seconds) {
                this.stop();
                onDone?.();
            }
        });
    }

    stop() {
        this._timeline?.stop();
        this._timeline = null;
    }
}
