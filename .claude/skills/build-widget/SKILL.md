---
name: build-widget
description: Builds, changes and fixes desktop widgets for macmodubuntu (the Mac Motion GNOME extension on Ubuntu) - the glass cards on the desktop such as clock, calendar, weather and notes. Use it whenever someone wants something shown on their Ubuntu desktop or "as a widget" - a countdown, git status, stock price, to-do list, server status, habit tracker, a command's output, anything from a web address - or wants a widget redesigned, resized, given options, or repaired because it says "This widget has a mistake in it". Also use it when they mention suryaOS widgets, the Edit Widgets gallery, or files in ~/.local/share/mac-motion/widgets, even if they don't say "skill" or "extension". Not for phone widgets, web page widgets or GTK app windows.
---

# Build a widget

A widget is one JavaScript file with a `build(kit)` function. It runs inside GNOME Shell on a glass plate that the
extension draws, moves, saves and cleans up. You only fill the plate. The running desktop loads a new or edited
file within a second, without logging out.

## Steps

1. **Settle what it shows.** Decide the one thing a glance should tell. Pick sensible defaults and go; ask only when
   you can't guess something that matters, such as which server or which city, and then make it an option anyway.
2. **Copy the template**: `assets/template.js`. Write the file in the person's working folder or a temporary one, named
   in lowercase with dashes (`exam-countdown.js`); the name is the widget's identity, so keep it when changing one.
   To change an existing widget, start from its file: their own are in `~/.local/share/mac-motion/widgets/`, the
   built-in ones in `extension/mac-motion@macmodubuntu/widgets/`. A file of their own with a built-in name replaces it.
3. **Read `references/kit.md`** for everything `kit` offers. For a drawing, look at the built-in `activity.js`; for the
   web, `weather.js`; for options, `clock.js`.
4. **Preview it** and look at the pictures:
   ```bash
   scripts/preview.sh exam-countdown.js --options '{"title": "Finals", "date": "2027-05-03"}'
   ```
   It runs the widget in a hidden desktop (about 10 seconds), prints `ok` or `PROBLEM` lines, and saves two pictures
   with every size on a bright and a dark wallpaper: `…-glass.png`, and `…-solid.png` for Power Saver. Open both.
   `ok` means nothing broke and nothing sticks out. Whether it looks right only you can see. If a click does something,
   add `--click` to see what comes of it. Run at most two previews at once.
5. **Fix and repeat** until there are no `PROBLEM` lines and the pictures look like they came with the system. A `note`
   lists texts that end in "…": fine for names that people type, not for your own words. Preview the awkward states
   too: options not set, no network, long names, zero and many items, nonsense typed into an option.
6. **Install it**, once they want it on their desktop (asking you to build a widget for their desktop is that):
   ```bash
   scripts/install.sh exam-countdown.js medium     # leave out the size to only put it in the gallery
   ```
   Then tell them: drag to move, right-click for size and options, "Edit Widgets" in the right-click menu for the rest.

## The shape of a widget

```js
export default {
    name: 'Countdown',                              // in the gallery
    description: 'The days until something you look forward to.',
    icon: 'alarm-symbolic',                         // a symbolic icon name
    sizes: ['small', 'medium'],                     // small 134x134, medium 312x134, large 312x312 inside the padding
    options: [
        {key: 'title', name: 'What', type: 'text', value: 'New Year'},
        {key: 'date', name: 'Date (year-month-day)', type: 'text', value: '2027-01-01'},
    ],

    build(kit) {
        const {title, date} = kit.options;
        const days = kit.label('', 'number');
        kit.add(kit.label(title, 'title', {color: 'orange'}), kit.space(), days, kit.label('days to go', 'note'));
        kit.every(60, () => {
            const left = Math.ceil((new Date(`${date}T00:00`) - Date.now()) / 86400000);
            days.text = Number.isNaN(left) ? '–' : `${Math.max(0, left)}`;
        });
        kit.click(() => kit.edit());
    },
};
```

`build` runs once per placed widget, again after its options or size change. Build the parts first, then fill them in
from `kit.every`, so the plate never flashes empty and updates don't rebuild anything.

## What makes it look right

These cards sit next to Apple-like ones, and the eye notices the odd one out.

- **One hero.** One big thing (`number` or a drawing), a small line that names it, maybe one more line. When a
  small widget gets crowded, move the least important line to medium.
- **Edges, not the middle.** Text starts at the top left; the last line sits at the bottom. Put `kit.space()` between
  them instead of guessing heights.
- **White, with one colour.** White text, `note` for what matters less, and one accent from `kit.colors` for the
  title or the drawing. Red and green only when they mean something. Blue and indigo are hard to read as text on glass
  over a bright wallpaper; keep them for drawings.
- **Medium is not a stretched small.** Use the extra width for something new: a list, the next hours, a chart.
- **Never draw a background or a border.** The plate is there already, as glass or solid. `fill: true` is for
  pictures that should reach the edges.
- **Say something kind when there is nothing.** "Click to choose a city", "No events today". Never an empty plate,
  `undefined`, `NaN` or a raw error.

## What keeps the desktop healthy

The code runs inside the desktop itself, so a slow or forgetful widget is felt everywhere.

- Start everything through the kit: `kit.every`, `kit.connect`, `kit.command`, `kit.fetch`. It all stops with the
  widget. A bare `GLib.timeout_add` or `.connect` runs until the next log out.
- Never block. No `GLib.spawn_command_line_sync`, no loops that wait, no big files read with `load_contents`; the
  whole desktop freezes for that time. Use `await kit.command([...])` and `await kit.read(path)`.
- Refresh as rarely as the thing changes: a clock each second, a web page every 15 minutes or more. Laptops run on
  batteries and web services block those who ask too often.
- `kit.fetch`, `kit.read` and `kit.command` give `null` when they fail. Keep showing the last good value then.
- Commands take a list, `['git', '-C', folder, 'status']`, never one string through a shell: option values are typed
  by people.
- Keys and passwords don't go into the file or an option; options are saved as readable text. Prefer sources that need
  no key. If there is no way around one, read it from a file only that person can read, and tell them so.
- Say so when a widget sends something about the person to a web service, such as their city.

## If something is wrong

- *"This widget has a mistake in it and was stopped"*: `preview.sh` prints the line. On the real desktop:
  `journalctl --user -b -o cat | grep -A5 'Mac Motion widget'`.
- *Not in the gallery*: the file must end in `.js`, and widgets must be switched on in suryaOS.
- *Works in the preview, empty on the desktop, or the other way round*: the preview has an empty home folder; pass what
  the widget reads with `--with ~/that/file`. Commands only see `/usr/bin` there.
- *An icon is missing*: look for the name with `find /usr/share/icons/Adwaita ~/.local/share/icons -name '*-symbolic.svg'`.

To ship a widget with the project instead, put the file into `extension/mac-motion@macmodubuntu/widgets/` and preview it
from there; people get it with the next `install.sh` and log out.
