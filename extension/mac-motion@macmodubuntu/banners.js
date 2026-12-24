// Notification banners: slide in from the right edge and leave the same way.
import Clutter from 'gi://Clutter';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {State, Urgency} from 'resource:///org/gnome/shell/ui/messageTray.js';
import {Spring} from './spring.js';

const EDGE_ROOM = 40;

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
            spring.to(0, {
                response: 0.5, damping: 0.8,
                onDone: () => {
                    this._notificationState = State.SHOWN;
                    this._showNotificationCompleted();
                    this._updateState();
                },
            });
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
            if (animate) {
                spring.to(1, {response: 0.42, damping: 1, onDone: done});
            } else {
                spring.set(1);
                done();
            }
        };
    }

    disable() {
        const tray = Main.messageTray;
        this._spring.stop();
        delete tray._updateShowingNotification;
        delete tray._hideNotification;
        tray.bannerAlignment = this._alignment;
        tray._bannerBin.translation_x = 0;
        this._spring = null;
    }
}
