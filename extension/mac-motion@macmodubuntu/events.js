// The events from the calendars set up on this computer.
import * as CalendarUi from 'resource:///org/gnome/shell/ui/calendar.js';
import GObject from 'gi://GObject';
import {formatTime} from 'resource:///org/gnome/shell/misc/dateUtils.js';

// Not the source of GNOME's clock menu. A source knows one stretch of days, and GNOME's calendar asks for its
// own again whenever the source says that something changed. Asking the same source for other days makes each
// answer the reason for the next question, without end. This one is shared by our own parts only, and the
// stretch of days only ever grows, so nobody's days are taken away again.
let source = null;
let range = null;

function ask(begin, end) {
    if (range && range[0] <= begin && range[1] >= end)
        return;
    range = range ? [range[0] < begin ? range[0] : begin, range[1] > end ? range[1] : end] : [begin, end];
    source?.requestRange(...range);
}

/** To be called when the extension is switched off. */
export function forgetEvents() {
    source?.destroy();
    source = range = null;
}

/** Can be given to GNOME's calendar as its source. It lets go of everything when `owner` is destroyed. */
export const Events = GObject.registerClass(
class MacMotionEvents extends CalendarUi.EmptyEventSource {
    follow(owner) {
        source ??= new CalendarUi.DBusEventSource();
        source.connectObject('changed', () => this.emit('changed'), 'notify::has-calendars', () => this.emit('changed'), owner);
        const now = new Date();
        ask(new Date(now.getFullYear(), now.getMonth(), 1), new Date(now.getFullYear(), now.getMonth() + 1, 14));
    }

    get hasCalendars() {
        return source?.hasCalendars ?? false;
    }

    requestRange(begin, end) {
        ask(begin, end);
    }

    getEvents(begin, end) {
        return source?.getEvents(begin, end) ?? [];
    }

    hasEvents(day) {
        return source?.hasEvents(day) ?? false;
    }
});

/** What is still to come today, in at most two lines. Empty when no calendar is set up. */
export function today(events) {
    if (!events.hasCalendars)
        return '';
    const now = new Date();
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const left = events.getEvents(now, midnight);
    if (!left.length)
        return 'No more events today';
    const [{date, summary}] = left;
    const when = date > now ? `${formatTime(date, {timeOnly: true}).trim()} ` : '';
    return `${when}${summary}${left.length > 1 ? `\n+${left.length - 1} more` : ''}`;
}
