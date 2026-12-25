// Windows coming and going. Opening: a window comes up from its middle, already near its size.
// Genie minimize: a shader works out, for every pixel on screen, which part of the window shows
// there: first the bottom edge is pulled into the dock icon, then the rest is drawn down after it.
import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Tween} from './spring.js';

const SECONDS = 0.56;
const OPENING = {scale: 0.9, duration: 220, mode: Clutter.AnimationMode.EASE_OUT_CUBIC};
const TYPES = [Meta.WindowType.NORMAL, Meta.WindowType.DIALOG, Meta.WindowType.MODAL_DIALOG];

const DECLARATIONS = `
uniform sampler2D tex;
uniform vec4 target;   // where the texture sits on the layer: x, y, width, height
uniform vec4 window;   // left, top, right, bottom
uniform vec3 icon;     // left, right, y
uniform float progress;

float ramp(float from, float to, float v) { return smoothstep(from, to, v); }

vec4 genie(vec2 pos) {
    float pinch = ramp(0.0, 0.46, progress);
    float reach = ramp(0.0, 0.40, progress);
    float drain = clamp((progress - 0.20) / 0.80, 0.0, 1.0);
    drain = drain * drain * (1.8 - 0.8 * drain);

    float top = mix(window.y, icon.z, drain);
    float bottom = mix(window.w, icon.z, reach);
    float along = clamp((pos.y - window.y) / max(icon.z - window.y, 1.0), 0.0, 1.0);
    float curve = along * along * (3.0 - 2.0 * along) * pinch;
    float left = mix(window.x, icon.x, curve);
    float right = mix(window.z, icon.y, curve);

    vec2 at = vec2((pos.x - left) / max(right - left, 0.5), (pos.y - top) / max(bottom - top, 0.5));
    if (at.x < 0.0 || at.x > 1.0 || at.y < 0.0 || at.y > 1.0)
        return vec4(0.0);
    vec2 source = vec2(mix(window.x, window.z, at.x), mix(window.y, window.w, at.y));
    return texture2D(tex, (source - target.xy) / target.zw);
}`;

const CODE = `
vec2 pos = target.xy + cogl_tex_coord_in[0].xy * target.zw;
vec4 sum = vec4(0.0);
for (int i = 0; i < 4; i++)
    for (int j = 0; j < 4; j++)
        sum += genie(pos + (vec2(float(i), float(j)) - 1.5) / 4.0);
cogl_color_out = sum / 16.0 * cogl_color_in * (1.0 - smoothstep(0.93, 1.0, progress));`;

const GenieEffect = GObject.registerClass(
class MacMotionGenieEffect extends Shell.GLSLEffect {
    _init(params) {
        super._init(params);
        this._at = Object.fromEntries(['target', 'window', 'icon', 'progress']
            .map(name => [name, this.get_uniform_location(name)]));
    }

    vfunc_build_pipeline() {
        this.add_glsl_snippet(Cogl.SnippetHook.FRAGMENT, DECLARATIONS, CODE, true);
    }

    /** Clutter pads the texture by 2px on the top left and 1px on the bottom right. */
    setLayerSize(width, height) {
        this.set_uniform_float(this._at.target, 4, [-2, -2, width + 3, height + 3]);
    }

    setShape(windowBox, iconBox) {
        this.set_uniform_float(this._at.window, 4, windowBox);
        this.set_uniform_float(this._at.icon, 3, iconBox);
    }

    setProgress(v) {
        this.set_uniform_float(this._at.progress, 1, [v]);
        this.queue_repaint();
    }
});

export class Genie {
    constructor(dock) {
        this._dock = dock;
        this._running = new Map();
        this._skip = new Set();
    }

    /** The next time this window hides or comes back, it does so at once. */
    skip(actor) {
        this._skip.add(actor);
    }

    enable() {
        // Step in for GNOME's own two handlers while this is on.
        const wm = this._wm = global.window_manager;
        this._blocked = ['minimize', 'unminimize'].map(signalId => {
            const id = GObject.signal_handler_find(wm, {signalId});
            GObject.signal_handler_block(wm, id);
            return id;
        });
        this._ids = [
            wm.connect('minimize', (_wm, actor) =>
                this._run(actor, false, () => wm.completed_minimize(actor))),
            wm.connect('unminimize', (_wm, actor) =>
                this._run(actor, true, () => wm.completed_unminimize(actor))),
            wm.connect('map', (_wm, actor) => this._open(actor)),
            wm.connect('kill-window-effects', (_wm, actor) => this._running.get(actor)?.()),
            wm.connect('destroy', (_wm, actor) => {
                this._skip.delete(actor);
                this._running.get(actor)?.();
            }),
        ];
    }

    disable() {
        [...this._running.values()].forEach(finish => finish());
        this._skip.clear();
        this._ids.forEach(id => this._wm.disconnect(id));
        this._blocked.forEach(id => GObject.signal_handler_unblock(this._wm, id));
    }

    /** GNOME's own handler has just made the window tiny, to let it grow out of its bottom edge. */
    _open(actor) {
        if (!Main.wm._mapping.has(actor))
            return;
        const {scale, ...how} = OPENING;
        actor.set_pivot_point(0.5, 0.5);
        actor.set_scale(scale, scale);
        actor.ease = params => {
            delete actor.ease;
            actor.ease({...params, ...how});
        };
    }

    _run(actor, opening, completed) {
        this._running.get(actor)?.();
        const metaWindow = actor.meta_window;
        const [hasIcon, icon] = metaWindow.get_icon_geometry();
        if (this._skip.delete(actor) || !hasIcon || !TYPES.includes(metaWindow.window_type) || !St.Settings.get().enable_animations ||
            !Main.wm._shouldAnimate()) {
            completed();
            return;
        }

        const monitor = Main.layoutManager.monitors[metaWindow.get_monitor()] ?? Main.layoutManager.primaryMonitor;
        const layer = new St.Widget({
            x: monitor.x, y: monitor.y, width: monitor.width, height: monitor.height, clip_to_allocation: true,
        });
        layer.add_child(new Clutter.Clone({source: actor, x: actor.x - monitor.x, y: actor.y - monitor.y}));
        const effect = new GenieEffect();
        layer.add_effect(effect);
        // Behind the dock, so the window slips away behind its icon.
        const dock = this._dock.actor;
        if (dock?.get_parent() === Main.uiGroup)
            Main.uiGroup.insert_child_below(layer, dock);
        else
            Main.uiGroup.add_child(layer);

        // Glass can't blur what is behind a bent copy, so Finder's pane is a plain one on the way.
        const pane = actor.get_children().find(c => c instanceof St.Widget && c.has_style_class_name('mm-window'));
        const glass = pane?.style_class;
        pane?.set_style_class_name('mm-window mm-window-moving');

        const box = [actor.x - monitor.x, actor.y - monitor.y,
            actor.x - monitor.x + actor.width, actor.y - monitor.y + actor.height];
        const center = icon.x - monitor.x + icon.width / 2;
        effect.setLayerSize(monitor.width, monitor.height);
        effect.setShape(box, [center - icon.width * 0.36, center + icon.width * 0.36,
            icon.y - monitor.y + icon.height * 0.5]);
        effect.setProgress(opening ? 1 : 0);
        actor.opacity = 0;

        let tween = null;
        const finish = () => {
            if (!this._running.delete(actor))
                return;
            tween?.stop();
            completed();
            actor.opacity = 255;
            pane?.set_style_class_name(glass);
            layer.destroy();
        };
        this._running.set(actor, finish);
        tween = new Tween(SECONDS, t => effect.setProgress(opening ? 1 - t : t), finish);
    }
}
