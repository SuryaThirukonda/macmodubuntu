// Today's events, read from GNOME's own calendar service, which the clock menu already runs.
import {EmptyEventSource} from 'resource:///org/gnome/shell/ui/calendar.js';
import GObject from 'gi://GObject';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {formatTime} from 'resource:///org/gnome/shell/misc/dateUtils.js';

const source = () => Main.panel.statusArea.dateMenu._eventSource;

/** Passes on what GNOME's source knows, and lets go of it when `owner` is destroyed. */
export const Events = GObject.registerClass(
class MacMotionEvents extends EmptyEventSource {
    follow(owner) {
        source()?.connectObject('changed', () => this.emit('changed'), owner);
    }

    get hasCalendars() {
        return source()?.hasCalendars ?? false;
    }

    requestRange(begin, end) {
        source()?.requestRange(begin, end);
    }

    getEvents(begin, end) {
        return source()?.getEvents(begin, end) ?? [];
    }

    hasEvents(day) {
        return source()?.hasEvents(day) ?? false;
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
