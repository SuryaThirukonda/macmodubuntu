# The kit

Everything a widget needs comes from `kit`. Plain GNOME libraries work too: `import GLib from 'gi://GLib';`

- [Space](#space) · [Layout](#layout) · [Text and pictures](#text-and-pictures) · [Drawing](#drawing)
- [Time, signals, clicks](#time-signals-clicks) · [Options](#options) · [Information](#information) · [Recipes](#recipes)

## Space

| `kit.size` | plate | `kit.width` x `kit.height` (inside 16 px padding) |
|---|---|---|
| `small` | 166 x 166 | 134 x 134 |
| `medium` | 344 x 166 | 312 x 134 |
| `large` | 344 x 344 | 312 x 312 |

With `fill: true` next to `name`, there is no padding, for pictures. `kit.fullWidth` and `kit.fullHeight` are the plate.

## Layout

| | |
|---|---|
| `kit.add(a, b, …)` | puts parts into the widget, one below the other; `null` is skipped |
| `kit.row([…], look)` `kit.column([…], look)` | side by side, or below each other. look: `spacing`, `grow: true` (take the room that is left; several share it equally), `align` (where the box itself sits across its direction: `start` `center` `end`), `style` (CSS), and for rows `items` (where the parts sit in the row's height: `start` `center` `end`) |
| `kit.stack([…])` | on top of each other, centred, such as an icon in a ring |
| `kit.space()` | takes the room that is left; pushes what follows to the bottom or the right |

To push the second part to the right edge: `kit.row([a, kit.space(), b])`. A row that
should be as wide as the widget needs a `kit.space()` or a part that grows. `part.destroy_all_children()` empties a box,
`box.add_child(part)` fills it again, `part.visible = false` hides a part.

## Text and pictures

`kit.label(text, kind, {lines, align, color, grow, style})`; change it later with `label.text = '…'`.

| kind | looks like | line height |
|---|---|---|
| `number` | 42 px light: the hero | 50 |
| `big` | 24 px semibold | 29 |
| `title` | 15 px semibold | 18 |
| `body` | 13 px | 16 |
| `heading` | 12 px bold, dimmed | 15 |
| `note` | 12 px, dimmed | 15 |
| `small` | 11 px, dimmed | 13 |

`lines: 3` wraps up to three lines; otherwise text ends in "…". A width for a column that must not grow with its text:
`style: 'width: 150px;'`. Small numbers don't fit in `number` beyond about 5 characters in a small widget.

| | |
|---|---|
| `kit.icon(name, size, {color})` | a symbolic icon; change it with `icon.icon_name = '…'` |
| `kit.button(icon, fn, {size, icon})` | a round button; the only part that takes clicks away from the widget |
| `kit.image(path, width, height, {radius})` | a local picture that fills the space; `image.setImage(path)` changes it |

Colours, by name or `[r, g, b]` from 0 to 1: `white gray red orange yellow green mint teal blue indigo purple pink`.

## Drawing

`kit.canvas(width, height, (cr, w, h) => {…})` draws with Cairo; `canvas.redraw()` draws again.

```js
const chart = kit.canvas(kit.width, 60, (cr, w, h) => {
    const top = Math.max(...values, 1), bar = w / values.length;
    values.forEach((v, i) => {
        cr.setSourceRGB(...kit.colors.teal);
        cr.rectangle(i * bar + 1, h - h * v / top, bar - 2, h * v / top);
        cr.fill();
    });
});
```

- `kit.ring(cr, x, y, radius, thickness, value, color)`: an activity ring, `value` from 0 to 1. The radius is to the
  middle of the line, so leave half the thickness free.
- `kit.face(cr, w, h, time, {seconds})`: a clock face for a GLib.DateTime.
- For text in a drawing, put a label over it with `kit.stack`.

## Time, signals, clicks

| | |
|---|---|
| `kit.every(seconds, fn)` | runs `fn` now and then again, on the beat of the clock up to 60. `fn` may be async |
| `kit.connect(object, signal, fn)` | like `object.connect`, ends with the widget |
| `kit.onRemove(fn)` | for anything else that has to be ended |
| `kit.click(fn)` | a click on the widget |
| `kit.open(what)` | an app (`'org.gnome.Calendar.desktop'`), a file or folder (`'~/Documents'`) or a web address |

## Options

The person sets them by right-click, Edit. `kit.options.key` has the value.

| type | |
|---|---|
| `text` | `value: ''`, and `lines: 6` for a larger field. Also for a folder or file: people type `~/Projects`, `kit.path` resolves it |
| `toggle` | `value: true` |
| `choice` | `choices: ['Small', 'Large'], value: 'Small'`, or `[['km', 'Kilometres'], ['mi', 'Miles']], value: 'km'` when the saved value should differ from the word |
| `city` | `value: null`; gives `{name, place, latitude, longitude, timezone}` |

`sizes: ['medium']` in an option shows it only for that size. `kit.setOption(key, value)` saves a value and builds the
widget again, for a counter or a tick box; `kit.edit()` opens the options. A key doesn't have to be in the list above, so
history can be kept the same way (`kit.setOption('days', [...])`, read back from `kit.options.days`). It belongs to that
one card: a second card of the same widget has its own, and removing the card deletes it. Tell people so when the data
matters to them. There is no number or date type: use text and
be ready for anything in it.

## Information

| | |
|---|---|
| `kit.now(city)` | the time as a GLib.DateTime, here or in a `city` option; `.format('%H:%M')` |
| `await kit.read('~/file.txt')` | the text of a file, or `null` |
| `await kit.command(['df', '-h'])` | what a command prints, or `null` when it fails |
| `await kit.fetch(address)` `await kit.fetchJson(address)` | a web address, or `null` |
| `kit.path('~/x')` | the full path |
| `kit.events` | the person's calendars, see the built-in `calendar.js` |
| `kit.media.players` | what is playing, see the built-in `music.js` |

After an `await`, nothing continues if the widget was removed meanwhile, so there is no need to check.

## Recipes

**A list that changes.** Keep the box, replace its rows:

```js
const list = kit.column([], {spacing: 4, grow: true});
kit.add(kit.label('Changed files', 'title', {color: 'mint'}), list);
kit.every(30, async () => {
    const text = await kit.command(['git', '--no-optional-locks', '-C', kit.path(kit.options.folder), 'status', '--short']);
    list.destroy_all_children();
    const lines = (text ?? '').split('\n').filter(Boolean);
    const room = kit.size === 'large' ? 14 : 5;
    lines.slice(0, room).forEach(line => list.add_child(kit.label(line.slice(3), 'body')));
    if (!lines.length)
        list.add_child(kit.label(text === null ? 'No repository here' : 'All clean', 'note'));
});
```

**From the web, gently.** Every 15 minutes, keeping the last value when offline:

```js
kit.every(900, async () => {
    const data = await kit.fetchJson(`https://api.example.org/v1?q=${encodeURIComponent(kit.options.name)}`);
    if (data)
        value.text = `${data.price}`;
    else if (value.text === '–')
        note.text = 'No connection';
});
```

**A counter or tick box** that is remembered:

```js
kit.add(kit.label(`${kit.options.count}`, 'number'), kit.space(),
    kit.row([kit.button('list-remove-symbolic', () => kit.setOption('count', kit.options.count - 1)), kit.space(),
        kit.button('list-add-symbolic', () => kit.setOption('count', kit.options.count + 1))]));
```

with `options: [{key: 'count', name: 'Count', type: 'text', value: 0}]`; convert with `Number()` as people may edit it.
