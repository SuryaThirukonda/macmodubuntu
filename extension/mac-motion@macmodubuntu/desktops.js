// Switching desktops: GNOME already tracks the fingers 1:1. This replaces the finish with a
// spring that carries on at the speed the fingers left it. macOS does not overshoot here.
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import {MonitorGroup} from 'resource:///org/gnome/shell/ui/workspaceAnimation.js';
import {WorkspaceSwitcherPopup} from 'resource:///org/gnome/shell/ui/workspaceSwitcherPopup.js';
import {Spring} from './spring.js';

export class Desktops {
    enable() {
        // A Mac shows no row of dots while desktops change.
        this._display = WorkspaceSwitcherPopup.prototype.display;
        WorkspaceSwitcherPopup.prototype.display = () => {};
        const proto = MonitorGroup.prototype;
        const updateSwipe = this._updateSwipe = proto.updateSwipeForMonitor;

        proto.updateSwipeForMonitor = function (...args) {
            const before = this.progress;
            updateSwipe.apply(this, args);
            const now = GLib.get_monotonic_time() / 1e6;
            const dt = now - (this._mmLast ?? now);
            this._mmVelocity = dt > 0 && dt < 0.1 ? (this.progress - before) / dt : 0;
            this._mmLast = now;
        };

        proto.ease_property = function (name, target, params) {
            if (name !== 'progress') {
                Clutter.Actor.prototype.ease_property.call(this, name, target, params);
                return;
            }
            if (!this._mmSpring) {
                this._mmSpring = new Spring({onUpdate: v => (this.progress = v)});
                this.connect('destroy', () => this._mmSpring.stop());
            }
            this._mmSpring.value = this.progress;
            this._mmSpring.to(target, {
                response: 0.55, damping: 1,
                velocity: this._mmVelocity ?? 0,
                onDone: () => {
                    params.onComplete?.();
                    params.onStopped?.(true);
                },
            });
            this._mmVelocity = 0;
        };

        // GNOME calls this when a new swipe grabs a switch that is still moving.
        proto.remove_all_transitions = function () {
            this._mmSpring?.stop();
            Clutter.Actor.prototype.remove_all_transitions.call(this);
        };
    }

    disable() {
        WorkspaceSwitcherPopup.prototype.display = this._display;
        delete MonitorGroup.prototype.ease_property;
        delete MonitorGroup.prototype.remove_all_transitions;
        MonitorGroup.prototype.updateSwipeForMonitor = this._updateSwipe;
    }
}
