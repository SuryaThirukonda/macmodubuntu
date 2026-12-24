// The motion engine. Everything here moves through a Spring or a Tween.
//
// A Spring is described like Apple's SwiftUI springs: `response` is roughly how long the
// movement takes in seconds, `damping` is how much it resists bouncing (1 = no bounce).
// Interrupting a spring keeps its current speed, so reversing mid-way never jerks.
import Clutter from 'gi://Clutter';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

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

/** Calls onFrame(seconds) on every screen refresh until it returns true or `maxSeconds` pass. */
function runTimeline(maxSeconds, onFrame) {
    const factor = slowDown();
    const timeline = new Clutter.Timeline({
        actor: Main.layoutManager.uiGroup,
        duration: Math.ceil(maxSeconds * 1000 * factor),
    });
    timeline.connect('new-frame', () => onFrame(timeline.get_elapsed_time() / 1000 / factor));
    timeline.connect('completed', () => onFrame(maxSeconds));
    timeline.start();
    return timeline;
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

    to(target, {response = this.response, damping = this.damping, delay = 0, velocity, onDone} = {}) {
        this.stop();
        this.target = target;
        const x0 = this.value;
        const v0 = velocity ?? this.velocity;

        if (!animationsEnabled()) {
            this._finish(onDone);
            return;
        }

        const limit = delay + response * 6;
        this._timeline = runTimeline(limit, elapsed => {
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
        this._timeline = runTimeline(seconds, t => {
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
