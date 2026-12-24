// Control center: grows out of its top bar icon and settles with a slight bounce.
// macOS closes it faster than it opens, and without a bounce.
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {PopupAnimation} from 'resource:///org/gnome/shell/ui/boxpointer.js';
import {Spring, clamp01, lerp} from './spring.js';

const CLOSED_SCALE = 0.25;

export class ControlCenter {
    enable() {
        const box = this._box = Main.panel.statusArea.quickSettings.menu._boxPointer;
        const {open, close} = Object.getPrototypeOf(box);
        const spring = this._spring = new Spring({
            onUpdate: v => {
                // Pivot on the icon that opened it, not on the middle of the panel.
                if (box.width > 0)
                    box.set_pivot_point(clamp01(box._arrowOrigin / box.width), 0);
                const scale = lerp(CLOSED_SCALE, 1, v);
                box.set_scale(scale, scale);
                box.opacity = Math.round(255 * clamp01(v * 2.2));
            },
        });

        box.open = function (animate, onComplete) {
            if (!(animate & PopupAnimation.FULL)) {
                spring.set(1);
                open.call(this, animate, onComplete);
                return;
            }
            open.call(this, PopupAnimation.NONE, onComplete);
            spring.onUpdate(spring.value);
            spring.to(1, {response: 0.42, damping: 0.74});
        };
        box.close = function (animate, onComplete) {
            if (!this.visible)
                return;
            if (!(animate & PopupAnimation.FULL)) {
                spring.set(0);
                close.call(this, animate, onComplete);
                return;
            }
            this._muteInput = this._muteKeys = true;
            spring.to(0, {
                response: 0.26, damping: 1,
                onDone: () => close.call(this, PopupAnimation.NONE, onComplete),
            });
        };
    }

    disable() {
        this._spring.stop();
        delete this._box.open;
        delete this._box.close;
        this._box.set_scale(1, 1);
        this._box = this._spring = null;
    }
}
