// Notification center: separate glass cards sweep in from the right edge, one just after another.
import Cairo from 'cairo';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';
import {Calendar} from 'resource:///org/gnome/shell/ui/calendar.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {MediaMessage, NotificationMessage} from 'resource:///org/gnome/shell/ui/messageList.js';
import {MprisSource} from 'resource:///org/gnome/shell/ui/mpris.js';
import {Events, today} from './events.js';
import {GLASS, Overlay} from './overlay.js';
import {Spring} from './spring.js';

const COLUMN = 344;
const MARGIN = 8;
const GAP = 12;
const ROOM = 40;            // space left of the cards, for the bounce and the shadows
const STAGGER = 0.035;
const below = gap => `margin-bottom: ${gap}px;`;

function drawClock(area) {
    const cr = area.get_context();
    const [w, h] = area.get_surface_size();
    const r = Math.min(w, h) / 2;
    const now = GLib.DateTime.new_now_local();
    cr.translate(w / 2, h / 2);
    cr.setSourceRGBA(1, 1, 1, 0.95);
    cr.arc(0, 0, r, 0, 2 * Math.PI);
    cr.fill();
    cr.setLineCap(Cairo.LineCap.ROUND);
    const hand = (turn, length, width, rgb) => {
        cr.setSourceRGB(...rgb);
        cr.setLineWidth(width);
        cr.moveTo(0, 0);
        cr.lineTo(Math.sin(turn * 2 * Math.PI) * length, -Math.cos(turn * 2 * Math.PI) * length);
        cr.stroke();
    };
    for (let i = 0; i < 12; i++) {
        cr.save();
        cr.rotate(i * Math.PI / 6);
        cr.setSourceRGB(0.25, 0.25, 0.27);
        cr.setLineWidth(2);
        cr.moveTo(0, -r * 0.88);
        cr.lineTo(0, -r * 0.78);
        cr.stroke();
        cr.restore();
    }
    const minutes = now.get_minute() + now.get_second() / 60;
    hand((now.get_hour() % 12 + minutes / 60) / 12, r * 0.5, 5, [0.1, 0.1, 0.12]);
    hand(minutes / 60, r * 0.74, 4, [0.1, 0.1, 0.12]);
    hand(now.get_second() / 60, r * 0.78, 1.5, [1, 0.58, 0]);
    cr.$dispose();
}

export class NotificationCenter extends Overlay {
    enable() {
        const dateMenu = this._dateMenu = Main.panel.statusArea.dateMenu;
        // macOS keeps the clock at the far right, right above the panel it opens.
        this._homeBox = dateMenu.container.get_parent();
        this._homeBox.remove_child(dateMenu.container);
        Main.panel._rightBox.add_child(dateMenu.container);
        dateMenu.menu.toggle = () => this.toggle();
        dateMenu.menu.open = () => this.open();
        dateMenu.menu.close = () => this.close();        // GNOME calls this when a card opens its app
        this._media = new MprisSource();
        this._cards = [];
    }

    disable() {
        this._clear();
        const {container, menu} = this._dateMenu;
        delete menu.toggle;
        delete menu.open;
        delete menu.close;
        container.get_parent().remove_child(container);
        this._homeBox.add_child(container);
        this._media = null;
    }

    open() {
        this.isOpen = true;
        if (!this.actor)
            this._build();
        else
            this._takeInput();
        this._cards.filter(card => card.gone).forEach(card => this._remove(card));
        this._cards.forEach(({spring}, i) =>
            spring.to(0, {response: 0.5, damping: 0.82, delay: Math.min(i, 9) * STAGGER}));
    }

    close() {
        if (!this.isOpen)
            return;
        this.isOpen = false;
        this._releaseInput();
        let left = this._cards.length;
        this._cards.forEach(({spring}, i) => spring.to(1, {
            response: 0.38, damping: 1, delay: Math.min(i, 9) * 0.015,
            onDone: () => --left === 0 && !this.isOpen && this._clear(),
        }));
    }

    /** Takes everything down at once. */
    _clear() {
        if (this._tick)
            GLib.source_remove(this._tick);
        this._tick = 0;
        this._media?.disconnectObject(this);
        Main.messageTray.disconnectObject(this);
        Main.messageTray.getSources().forEach(source => source.disconnectObject(this));
        this._cards.forEach(card => card.spring.stop());
        this._cards = [];
        if (this.actor)
            Main.messageTray.bannerBlocked = false;
        this._destroyLayer();
    }

    _build() {
        this._createLayer();
        const {width, height} = this._monitor;
        const top = Main.panel.height;
        this._list = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style: `padding: ${MARGIN}px ${MARGIN}px ${ROOM - GAP}px ${ROOM}px;`,
        });
        // The scrolled box cuts off whatever is in its own padding, so the padded list sits one level deeper.
        const scrolled = new St.BoxLayout();
        scrolled.add_child(this._list);
        this.actor.add_child(new St.ScrollView({
            x: width - COLUMN - MARGIN - ROOM, y: top, width: COLUMN + MARGIN + ROOM, height: height - top,
            hscrollbar_policy: St.PolicyType.NEVER, vscrollbar_policy: St.PolicyType.EXTERNAL,
            child: scrolled,
        }));
        this._list.set({reactive: true, x_expand: true});
        this._list.connect('button-press-event', (_a, event) => {        // the gaps count as empty space
            if (global.stage.get_event_actor(event) !== this._list)
                return Clutter.EVENT_PROPAGATE;
            this.close();
            return Clutter.EVENT_STOP;
        });

        this._media.players.forEach(player => this._addPlayer(player));
        this._media.connectObject('player-added', (_s, player) => this._addPlayer(player), this);

        this._clearButton = new St.Button({
            style_class: `mm-note-clear ${GLASS}`, label: 'Clear all', x_align: Clutter.ActorAlign.END,
        });
        this._clearButton.connect('clicked', () => this._cards.filter(c => c.notification).forEach(c => c.message.close()));
        this._add(this._clearButton);
        const sources = Main.messageTray.getSources();
        sources.flatMap(source => source.notifications)
            .sort((a, b) => b.datetime.compare(a.datetime))
            .forEach(notification => this._addNotification(notification));
        const watch = source => source.connectObject('notification-added',
            (_s, notification) => this._addNotification(notification, true), this);
        sources.forEach(watch);
        Main.messageTray.connectObject('source-added', (_t, source) => watch(source), this);
        Main.messageTray.bannerBlocked = true;           // new ones turn up here instead
        this._countNotifications();

        this._addWidgets();
    }

    /** Adds a card at the end, or before `next`. It waits off screen until its spring runs. */
    _add(actor, next = null) {
        const at = next ? this._cards.indexOf(next) : this._cards.length;
        this._list.insert_child_at_index(actor, next ? this._list.get_children().indexOf(next.actor) : -1);
        const spring = new Spring({value: 1, onUpdate: v => (actor.translation_x = v * (COLUMN + MARGIN + ROOM))});
        spring.set(1);
        actor.style = below(GAP);
        const card = {actor, spring};
        this._cards.splice(at, 0, card);
        return card;
    }

    _addMessage(message, next) {
        message.add_style_class_name('mm-note');
        message.x_expand = true;
        const card = this._add(new St.Bin({style_class: `mm-widget mm-note-card ${GLASS}`, width: COLUMN, child: message}), next);
        card.message = message;
        return card;
    }

    _addPlayer(player) {
        if (this._cards.some(c => c.player === player))
            return;
        const card = this._addMessage(new MediaMessage(player), this._cards[0]);
        card.player = player;
        this._media.connectObject('player-removed', (_s, gone) => gone === player && this._remove(card), card.actor);
        if (this.isOpen)
            card.spring.to(0, {response: 0.5, damping: 0.82});
    }

    _addNotification(notification, first = false) {
        const next = first
            ? this._cards[this._cards.findIndex(c => c.actor === this._clearButton) + 1]
            : null;
        const card = this._addMessage(new NotificationMessage(notification), next);
        card.notification = notification;
        notification.acknowledged = true;
        card.message.connect('close', () => this._remove(card));
        if (first) {
            this._countNotifications();
            card.spring.to(0, {response: 0.5, damping: 0.82});
        }
    }

    _countNotifications() {
        this._clearButton.visible = this._cards.some(c => c.notification);
    }

    /** The card leaves the way it came, and the ones below move up. */
    _remove(card) {
        if (!this._cards.includes(card))
            return;
        card.gone = true;
        if (!this.isOpen)              // already leaving with all the others
            return;
        this._cards.splice(this._cards.indexOf(card), 1);
        this._countNotifications();
        const {actor, spring} = card;
        actor.reactive = false;
        const fold = new Spring({value: actor.height + GAP, epsilon: 0.5, onUpdate: v => {
            actor.height = Math.max(0, v - GAP);
            actor.style = below(Math.max(0, Math.min(GAP, v)));
        }});
        const stop = () => [spring, fold].forEach(s => s.stop());
        actor.connect('destroy', stop);
        spring.to(1, {response: 0.38, damping: 1, onDone: () => {
            actor.child?.destroy();
            fold.to(0, {response: 0.3, damping: 1, onDone: () => actor.destroy()});
        }});
    }

    _addWidgets() {
        const half = Math.floor((COLUMN - GAP) / 2);
        const pair = new St.BoxLayout({style: `spacing: ${GAP}px; ${below(GAP)}`, width: COLUMN});
        this._list.add_child(pair);
        const add = actor => {
            const spring = new Spring({value: 1, onUpdate: v => (actor.translation_x = v * (COLUMN + MARGIN + ROOM))});
            spring.set(1);
            pair.add_child(actor);
            this._cards.push({actor, spring});
        };

        const events = new Events();
        const inside = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, x_expand: true, y_expand: true});
        const now = GLib.DateTime.new_now_local();
        inside.add_child(new St.Label({style_class: 'mm-widget-weekday', text: now.format('%A').toUpperCase()}));
        inside.add_child(new St.Label({style_class: 'mm-widget-day', text: now.format('%-d')}));
        const note = new St.Label({style_class: 'mm-widget-note', y_expand: true, y_align: Clutter.ActorAlign.END});
        note.clutter_text.set({line_wrap: true, ellipsize: Pango.EllipsizeMode.END});
        inside.add_child(note);
        const day = new St.Button({style_class: `mm-widget ${GLASS}`, width: half, height: half, child: inside});
        day.connect('clicked', () => {
            this.close();
            Shell.AppSystem.get_default().lookup_app('org.gnome.Calendar.desktop')?.activate();
        });
        add(day);

        const clock = new St.Bin({style_class: `mm-widget ${GLASS}`, width: half, height: half});
        clock.child = new St.DrawingArea({width: half - 32, height: half - 32});
        clock.child.connect('repaint', drawClock);
        add(clock);
        this._tick = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1, () => {
            clock.child.queue_repaint();
            return GLib.SOURCE_CONTINUE;
        });

        const calendar = new Calendar();
        events.follow(calendar);
        calendar.setEventSource(events);
        calendar.x_align = Clutter.ActorAlign.CENTER;
        this._add(new St.Bin({style_class: `mm-widget mm-month ${GLASS}`, width: COLUMN, child: calendar}));

        const tell = () => (note.text = today(events));
        events.connect('changed', tell);
        tell();
    }
}
