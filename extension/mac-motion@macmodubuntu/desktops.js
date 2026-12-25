// Switching desktops: GNOME already tracks the fingers 1:1. This replaces the finish with a
// spring that carries on at the speed the fingers left it. macOS does not overshoot here.
import Clutter from 'gi://Clutter';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {MonitorGroup} from 'resource:///org/gnome/shell/ui/workspaceAnimation.js';
import {WorkspaceSwitcherPopup} from 'resource:///org/gnome/shell/ui/workspaceSwitcherPopup.js';
import {Pace, Spring, forgetPauses} from './spring.js';

const MOTION = {response: 0.45, damping: 1};

export class Desktops {
    enable() {
        // A Mac shows no row of dots while desktops change.
        this._display = WorkspaceSwitcherPopup.prototype.display;
        WorkspaceSwitcherPopup.prototype.display = () => {};
        this._rememberPauses = forgetPauses(Main.wm._workspaceAnimation._swipeTracker);
        const proto = MonitorGroup.prototype;
        const updateSwipe = this._updateSwipe = proto.updateSwipeForMonitor;

        proto.updateSwipeForMonitor = function (...args) {
            updateSwipe.apply(this, args);
            this._mmPace ??= new Pace();
            this._mmPace.note(this.progress);
        };

        proto.ease_property = function (name, target, params) {
            if (name !== 'progress') {
                Clutter.Actor.prototype.ease_property.call(this, name, target, params);
                return;
            }
            if (!this._mmSpring) {
                this._mmSpring = new Spring({epsilon: 0.0012, onUpdate: v => (this.progress = v)});
                this.connect('destroy', () => this._mmSpring.stop());
            }
            this._mmSpring.value = this.progress;
            this._mmSpring.to(target, {
                ...MOTION,
                velocity: this._mmPace?.speed ?? 0,
                onDone: () => {
                    params.onComplete?.();
                    params.onStopped?.(true);
                },
            });
            this._mmPace?.forget();
        };

        // GNOME calls this when a new swipe grabs a switch that is still moving.
        proto.remove_all_transitions = function () {
            this._mmSpring?.stop();
            this._mmPace?.forget();
            Clutter.Actor.prototype.remove_all_transitions.call(this);
        };
    }

    disable() {
        this._rememberPauses();
        WorkspaceSwitcherPopup.prototype.display = this._display;
        delete MonitorGroup.prototype.ease_property;
        delete MonitorGroup.prototype.remove_all_transitions;
        MonitorGroup.prototype.updateSwipeForMonitor = this._updateSwipe;
    }
}
