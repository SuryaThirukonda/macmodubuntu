import {formatTime} from 'resource:///org/gnome/shell/misc/dateUtils.js';

export default {
    name: 'Calendar',
    description: 'Today and what is coming up, from your calendars.',
    icon: 'x-office-calendar-symbolic',
    sizes: ['small', 'medium', 'large'],

    build(kit) {
        const {events} = kit;
        const weekday = kit.label('', 'heading', {color: 'red'});
        const day = kit.label('', 'number');
        const list = kit.column([], {spacing: 3});
        const rows = kit.size === 'small' ? 2 : 3;

        const tell = () => {
            const now = new Date();
            const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
            const time = kit.now();
            weekday.text = time.format('%A').toUpperCase();
            day.text = time.format('%-d');
            events.requestRange(new Date(now.getFullYear(), now.getMonth(), 1), new Date(now.getFullYear(), now.getMonth() + 1, 7));
            const left = events.getEvents(now, end);
            list.destroy_all_children();
            if (!left.length)
                list.add_child(kit.label(events.hasCalendars ? 'No more events today' : 'No events today', 'note', {lines: 2}));
            for (const {date, summary} of left.slice(0, rows)) {
                const when = date > now ? `${formatTime(date, {timeOnly: true}).trim()}  ` : 'Now  ';
                list.add_child(kit.label(when + summary, 'note'));
            }
        };
        const today = kit.column([weekday, day, kit.space(), list], {grow: true});
        const {width, height} = kit;
        if (kit.size === 'small')
            kit.add(today);
        else if (kit.size === 'medium')
            kit.add(kit.row([kit.column([today], {style: `width: ${width - 188}px; height: ${height}px;`}), month(kit, 176, height)], {spacing: 12}));
        else
            kit.add(kit.column([today], {style: `height: ${118}px;`}), kit.space(), month(kit, width, 178));
        kit.every(60, tell);
        kit.connect(events, 'changed', tell);
        kit.click(() => kit.open('org.gnome.Calendar.desktop'));
    },
};

/** This month as a plain grid of numbers. */
function month(kit, w, h) {
    const area = kit.canvas(w, h, (cr, width, height) => {
        const now = kit.now();
        const first = now.add_days(1 - now.get_day_of_month());
        const lead = first.get_day_of_week() % 7;               // the week starts on Sunday
        const last = first.add_months(1).add_days(-1).get_day_of_month();
        const lines = Math.ceil((lead + last) / 7) + 1;
        const cell = [width / 7, height / lines];
        const write = (text, column, line, rgba) => {
            cr.setSourceRGBA(...rgba);
            const {width: tw, xBearing} = cr.textExtents(text);
            cr.moveTo((column + 0.5) * cell[0] - tw / 2 - xBearing, (line + 0.5) * cell[1] + size * 0.36);
            cr.showText(text);
        };
        cr.selectFontFace('SF Pro Display', 0, 1);
        const size = Math.min(13, height / 12.8);
        cr.setFontSize(size);
        [...'SMTWTFS'].forEach((letter, i) => write(letter, i, 0, [1, 1, 1, 0.5]));
        for (let d = 1; d <= last; d++) {
            const at = lead + d - 1;
            const [column, line] = [at % 7, Math.floor(at / 7) + 1];
            if (d === now.get_day_of_month()) {
                cr.setSourceRGB(...kit.colors.red);
                cr.arc((column + 0.5) * cell[0], (line + 0.5) * cell[1], size * 0.95, 0, 2 * Math.PI);
                cr.fill();
            }
            write(`${d}`, column, line, [1, 1, 1, column % 6 ? 1 : 0.6]);
        }
    });
    kit.every(60, area.redraw);
    return area;
}
