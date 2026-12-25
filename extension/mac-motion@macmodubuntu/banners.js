// Notification banners: slide in from the right edge and leave the same way, also when dragged there.
import Clutter from 'gi://Clutter';
import Shell from 'gi://Shell';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {State, Urgency} from 'resource:///org/gnome/shell/ui/messageTray.js';
import {Pace, Spring} from './spring.js';

const EDGE_ROOM = 40;
const PUT_AWAY = {part: 0.35, speed: 1.2};       // dragged this far, or thrown this fast (widths a second)

export class Banners {
    enable() {
        const tray = Main.messageTray;
        const bin = tray._bannerBin;
        this._alignment = tray.bannerAlignment;
        tray.bannerAlignment = Clutter.ActorAlign.END;

        // 1 is fully off screen, 0 is in place.
        const spring = this._spring = new Spring({
            value: 1,
            onUpdate: v => (bin.translation_x = v * (bin.width + EDGE_ROOM)),
        });
        let thrown;                // the speed it was let go with
        const settle = velocity => spring.to(0, {
            response: 0.5, damping: 0.8, velocity,
            onDone: () => {
                if (tray._notificationState !== State.SHOWING)
                    return;
                tray._notificationState = State.SHOWN;
                tray._showNotificationCompleted();
                tray._updateState();
            },
        });

        const drag = this._drag = new Clutter.PanGesture({pan_axis: Clutter.PanAxis.X, max_n_points: 1});
        const pace = new Pace();
        const held = () => [State.SHOWING, State.SHOWN].includes(tray._notificationState);
        let from = 0;
        drag.connect('recognize', () => {
            spring.stop();
            pace.forget();
            from = spring.value;
        });
        drag.connect('pan-update', () => {
            if (!held())
                return;
            const v = from + drag.get_accumulated_delta_abs().get_x() / (bin.width + EDGE_ROOM);
            spring.set(v < 0 ? v / 5 : v);             // to the left it only gives a little
            pace.note(spring.value);
        });
        drag.connect('end', () => {
            if (!held())
                return;
            const {speed} = pace;
            if (speed > PUT_AWAY.speed || (spring.value > PUT_AWAY.part && speed > -PUT_AWAY.speed)) {
                thrown = speed;
                tray._expireNotification();            // it stays in Notification Center
                thrown = undefined;
            } else {
                settle(speed);
            }
        });
        drag.connect('cancel', () => held() && settle());
        bin.add_action(drag);

        tray._updateShowingNotification = function () {
            const notification = this._notification;
            notification.acknowledged = true;
            notification.playSound();
            if (notification.urgency === Urgency.CRITICAL || notification.source.policy.forceExpanded)
                this._expandBanner(true);

            if (this._notificationState === State.HIDDEN)
                spring.value = 1;
            this._notificationState = State.SHOWING;
            bin.remove_all_transitions();
            bin.set({y: 0, opacity: 255, scale_x: 1, scale_y: 1});
            // The banner has no size until its first layout, so park it well off screen.
            bin.translation_x = spring.value * (Math.max(bin.width, 500) + EDGE_ROOM);
            settle();
        };

        tray._hideNotification = function (animate) {
            this._notificationFocusGrabber.ungrabFocus();
            this._banner.disconnectObject(this);
            this._resetNotificationLeftTimeout();
            bin.remove_all_transitions();
            this._notificationState = State.HIDING;
            const done = () => {
                this._notificationState = State.HIDDEN;
                this._hideNotificationCompleted();
                bin.translation_x = 0;
                this._updateState();
            };
            // GNOME lets one that was clicked or closed vanish at once. It slides out like the others,
            // but its buttons are dead: what they belong to is gone.
            const gone = this._notificationRemoved && Main.sessionMode.hasNotifications;
            if (gone)
                Shell.util_set_hidden_from_pick(this._banner, true);
            if (animate || gone) {
                spring.to(1, {response: 0.42, damping: 1, velocity: thrown, onDone: done});
            } else {
                spring.set(1);
                done();
            }
        };
    }

    disable() {
        const tray = Main.messageTray;
        this._spring.stop();
        tray._bannerBin.remove_action(this._drag);
        delete tray._updateShowingNotification;
        delete tray._hideNotification;
        tray.bannerAlignment = this._alignment;
        tray._bannerBin.translation_x = 0;
        this._spring = this._drag = null;
    }
}
