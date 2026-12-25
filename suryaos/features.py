#!/usr/bin/env python3
"""Everything suryaOS can switch, and the only place that says which settings belong to what.

The app (app.py) and install.sh both use this. A value is written down the first time it is replaced, in
~/.local/share/macmodubuntu/settings, so switching something off, or uninstalling, brings the old one back.

    features.py install        switch on what is new in this version; leaves alone what you changed since
    features.py status         list everything with on or off
    features.py on|off NAME... switch by hand
"""
import subprocess
import sys
from pathlib import Path

from gi.repository import Gio, GLib

HOME = Path.home()
STATE = HOME / '.local/share/macmodubuntu'
EXTENSIONS = HOME / '.local/share/gnome-shell/extensions'
MOTION = 'mac-motion@macmodubuntu'
GTK4 = HOME / '.config/gtk-4.0'

INTERFACE = 'org.gnome.desktop.interface'
WM = 'org.gnome.desktop.wm.keybindings'
KEYS = 'org.gnome.shell.keybindings'
SHELL = 'org.gnome.shell'
DOCK = 'org.gnome.shell.extensions.dash-to-dock'
MAC = 'org.gnome.shell.extensions.mac-motion'
BLUR = 'org.gnome.shell.extensions.blur-my-shell'
OWN_FOLDER = {MAC: MOTION, BLUR: 'blur-my-shell@aunetx',
              'org.gnome.shell.extensions.user-theme': 'user-theme@gnome-shell-extensions.gcampax.github.com'}

_settings = {}


def settings(schema):
    """The settings of a schema, also when it lives in an extension's own folder. None if it isn't there."""
    if schema not in _settings:
        source = Gio.SettingsSchemaSource.get_default()
        folder = next((f for name, f in OWN_FOLDER.items() if schema == name or schema.startswith(name + '.')), None)
        if folder and (EXTENSIONS / folder / 'schemas/gschemas.compiled').exists():
            source = Gio.SettingsSchemaSource.new_from_directory(str(EXTENSIONS / folder / 'schemas'), source, False)
        found = source.lookup(schema, True)
        _settings[schema] = Gio.Settings.new_full(found, None, None) if found else None
        if schema == SHELL:
            # GNOME restarts its extensions at every change of their list, and trips when two changes come
            # at once. So those are kept back until apply() sends them together.
            _settings[schema].delay()
    return _settings[schema]


def apply():
    """Makes changes real. Needed after any write to SHELL."""
    if settings(SHELL).props.has_unapplied:
        settings(SHELL).apply()
    Gio.Settings.sync()


# --- what was there before -------------------------------------------------------------------------

def _path(schema, key):
    return settings(schema).props.path + key


def remembered():
    """{full key: value as text, or '' for 'was never set'}"""
    file = STATE / 'settings'
    lines = file.read_text().splitlines() if file.exists() else []
    return dict(line.split('\t', 1) for line in lines if '\t' in line)


def remember(schema, key):
    path = _path(schema, key)
    # The lists of extensions change all the time. install.sh keeps its own list of the ones it added.
    if schema == SHELL or path in remembered():
        return
    STATE.mkdir(parents=True, exist_ok=True)
    value = settings(schema).get_user_value(key)
    with open(STATE / 'settings', 'a') as file:
        file.write(f'{path}\t{value.print_(True) if value else ""}\n')


# --- one setting of a feature ----------------------------------------------------------------------

class Set:
    """key = on. `off`: what off means, when it isn't simply 'as it was before'.
    `formerly`: what older versions of this project wrote; those are brought up to date."""

    def __init__(self, schema, key, on, off=None, formerly=()):
        self.schema, self.key, self.on, self.off, self.formerly = schema, key, on, off, formerly

    @property
    def there(self):
        s = settings(self.schema)
        return s is not None and s.props.settings_schema.has_key(self.key)

    @property
    def value(self):
        return settings(self.schema)[self.key]

    @property
    def is_on(self):
        return self.value == self.on

    def _write(self, value):
        settings(self.schema)[self.key] = value

    def switch(self, on):
        if on:
            remember(self.schema, self.key)
            self._write(self.on)
        elif self.off is not None:
            self._write(self.off)
        else:
            old = remembered().get(_path(self.schema, self.key), '')
            s = settings(self.schema)
            if old:
                s.set_value(self.key, GLib.Variant.parse(s.get_value(self.key).get_type(), old, None, None))
            if not old or self.is_on:           # it already was like this, so off is what Ubuntu has
                s.reset(self.key)

    def is_new(self):
        return _path(self.schema, self.key) not in remembered() or (self.value in self.formerly)


class Names(Set):
    """Takes names out of a list and puts others in, without touching the rest of it."""

    def __init__(self, schema, key, add=(), drop=()):
        super().__init__(schema, key, None)
        self.add, self.drop = add, drop

    @property
    def is_on(self):
        return set(self.add) <= set(self.value) and not set(self.drop) & set(self.value)

    def switch(self, on):
        now = self.value
        if on:
            remember(self.schema, self.key)
            new = [n for n in now if n not in self.drop] + [n for n in self.add if n not in now]
        else:
            old = remembered().get(_path(self.schema, self.key))
            had = GLib.Variant.parse(None, old, None, None).unpack() if old else \
                settings(self.schema).get_default_value(self.key).unpack()
            new = [n for n in now if n not in self.add or n in had] + [n for n in self.drop if n in had and n not in now]
        if new != now:
            self._write(new)


class AppStyle:
    """Newer apps read their look from ~/.config/gtk-4.0. Off takes the links to ours away."""
    schema, key, there = None, None, True
    links = ('gtk.css', 'gtk-dark.css')

    @staticmethod
    def _ours(path):
        return path.is_symlink() and str(path.readlink()) == 'gtk-Dark.css'

    @property
    def is_on(self):
        return self._ours(GTK4 / 'gtk.css')

    def switch(self, on):
        if not (GTK4 / 'gtk-Dark.css').exists():
            return
        for name in self.links:
            link, kept = GTK4 / name, STATE / 'gtk-4.0' / name
            if on and not self._ours(link):
                if link.exists() or link.is_symlink():
                    kept.parent.mkdir(parents=True, exist_ok=True)
                    link.replace(kept)
                link.symlink_to('gtk-Dark.css')
            elif not on and self._ours(link):
                link.unlink()
                if kept.exists() or kept.is_symlink():
                    kept.replace(link)

    def is_new(self):
        return False                            # install.sh makes the links


# --- the features ----------------------------------------------------------------------------------

class Feature:
    def __init__(self, name, title, note, parts, later=False):
        self.name, self.title, self.note, self.parts = name, title, note, parts
        self.later = later                      # open apps only follow when they are opened again

    @property
    def there(self):
        return all(part.there for part in self.parts)

    @property
    def is_on(self):
        return self.there and all(part.is_on for part in self.parts)

    def switch(self, on):
        for part in self.parts:
            part.switch(on)


def switch(names, on):
    for name in names:
        if name in FEATURES and FEATURES[name].there:
            FEATURES[name].switch(on)
    apply()


def motion(key, title, note, *more):
    return Feature(key, title, note, [Set(MAC, key, True, False), *more])


def extension(uuid):
    return [Names(SHELL, 'enabled-extensions', add=[uuid]), Names(SHELL, 'disabled-extensions', drop=[uuid])]


def _has_font(name):
    try:
        return bool(subprocess.run(['fc-list', name], capture_output=True, text=True).stdout.strip())
    except FileNotFoundError:
        return False


# Apple's licence does not allow passing its font on, so it is only used where it is already installed.
FONT = next((name for name in ('SF Pro Text', 'Inter') if _has_font(name)), None)

SECTIONS = {
    'motion': [
        motion('mission-control', 'Mission Control and gestures',
               'Three fingers up for all windows, down for one app’s windows. Also Show Desktop.'),
        motion('desktops', 'Desktops slide like on a Mac', 'Three fingers sideways.'),
        motion('apps-panel', 'Apps', 'The launcher that grows out of the dock.'),
        motion('control-center', 'Control Center', 'The menu at the top right opens as glass tiles.'),
        motion('notification-center', 'Notification Center', 'Click the clock.'),
        motion('banners', 'Notifications slide in from the right', 'Drag one aside to put it away.'),
        motion('search', 'Search', 'Super+Space: apps, files, sums, and questions for Claude.'),
        motion('genie', 'Genie effect', 'Windows pour into the dock when they are minimized, and open from their middle.'),
        motion('dock-hop', 'Apps hop in the dock while they open', ''),
    ],
    'glass': [
        Feature('glass-bar', 'Menu bar', '', [Set(BLUR + '.panel', 'blur', True, False)]),
        Feature('glass-dock', 'Dock', '', [Set(BLUR + '.dash-to-dock', 'blur', True, False)]),
        Feature('glass-menus', 'Menus, panels and widgets', '', [Set(BLUR + '.popup', 'blur', True, False)]),
        motion('finder-glass', 'Finder windows', 'Off makes them solid.'),
    ],
    'look': [
        Feature('theme', 'Mac windows and menus', 'Off brings Ubuntu’s own look back.', [
            Set(INTERFACE, 'gtk-theme', 'MacTahoe-Dark'),
            Set('org.gnome.shell.extensions.user-theme', 'name', 'MacTahoe-Dark'), AppStyle()], later=True),
        Feature('icons', 'Mac icons', '', [Set(INTERFACE, 'icon-theme', 'MacTahoe-dark')]),
        Feature('buttons', 'Window buttons on the left', 'Red, yellow and green.', [
            Set('org.gnome.desktop.wm.preferences', 'button-layout', 'close,minimize,maximize:')]),
        Feature('dark', 'Dark appearance', '', [Set(INTERFACE, 'color-scheme', 'prefer-dark', 'default')]),
        Feature('logo-menu', 'Apple menu', 'The logo at the left end of the menu bar.', extension('logomenu@aryan_k')),
        Feature('app-menus', 'App menus in the menu bar', 'File, Edit, View and so on.', extension('global-menu@unmade.space')),
    ],
    'dock': [
        Feature('dock-place', 'Dock at the bottom', 'Off is Ubuntu’s full-height bar at the side.', [
            Set(DOCK, 'dock-position', 'BOTTOM', 'LEFT'), Set(DOCK, 'extend-height', False, True)]),
        Feature('dock-hide', 'Hide behind windows', 'The dock comes back when the pointer touches the edge.', [
            Set(DOCK, 'dock-fixed', False, True)]),
        Feature('dock-displays', 'On every display', '', [Set(DOCK, 'multi-monitor', True, False)]),
        Feature('dock-trash', 'Trash in the dock', '', [Set(DOCK, 'show-trash', True, False)]),
    ],
    'widgets': [
        motion('widgets', 'Widgets on the desktop', 'Drag them to move them; right-click for size and options.'),
    ],
    'keyboard': [
        Feature('shortcuts', 'Mac shortcuts', 'With Super (the Windows key) in the place of ⌘.', [
            Set(MAC, 'quit-app', ['<Super>q'], []), Set(MAC, 'hide-app', ['<Super>h'], []),
            Names(WM, 'close', add=['<Super>w']),
            Names(WM, 'minimize', add=['<Super>m'], drop=['<Super>h']),
            Names(WM, 'toggle-fullscreen', add=['<Control><Super>f']),
            Names('org.gnome.settings-daemon.plugins.media-keys', 'screensaver', add=['<Control><Super>q']),
            Names(KEYS, 'toggle-message-tray', add=['<Super>v'], drop=['<Super>m']),
            Names(KEYS, 'screenshot', add=['<Shift><Super>3']),
            Names(KEYS, 'show-screenshot-ui', add=['<Shift><Super>4', '<Shift><Super>5']),
            Names(DOCK, 'shortcut', drop=['<Super>q']),
            Names(DOCK, 'app-shift-hotkey-3', drop=['<Shift><Super>3']),
            Names(DOCK, 'app-shift-hotkey-4', drop=['<Shift><Super>4']),
            Names(DOCK, 'app-shift-hotkey-5', drop=['<Shift><Super>5'])]),
        Feature('search-key', 'Super+Space opens search', 'GNOME uses it to change the keyboard language.', [
            Names(WM, 'switch-input-source', drop=['<Super>space'])]),
    ],
}
if FONT:
    SECTIONS['look'].insert(2, Feature('font', f'Apple’s font ({FONT})' if FONT.startswith('SF') else f'{FONT}, a font like Apple’s', '', [
        Set(INTERFACE, 'font-name', f'{FONT} 11'), Set(INTERFACE, 'document-font-name', f'{FONT} 11'),
        Set('org.gnome.desktop.wm.preferences', 'titlebar-font', f'{FONT} Semi-Bold 11')], later=True))
FEATURES = {feature.name: feature for section in SECTIONS.values() for feature in section}

# Our own kinds of glass, added to the ones Blur my Shell comes with. Menus: darker, so text stays readable.
# The bar: only the blur of liquid glass. Its rim, bent edges, shadow, grain and stronger colors would show where the bar ends.
GLASS = {
    'pipeline_macos_menu': """{'name': <'macOS Menu Glass'>, 'effects': <[
        <{'type': <'luminosity'>, 'id': <'effect_macos_menu_luminosity'>, 'params': <{'saturation_multiplicator': <1.3>}>}>,
        <{'type': <'refraction'>, 'id': <'effect_macos_menu_refraction'>, 'params': <{
            'blur_radius': <26.0>, 'tint': <0.55>, 'tint_color': <(0.11, 0.11, 0.12, 1.0)>}>}>,
        <{'type': <'noise'>, 'id': <'effect_macos_menu_noise'>, 'params': <{'noise': <0.05>}>}>]>}""",
    'pipeline_macos_bar': """{'name': <'macOS Menu Bar'>, 'effects': <[
        <{'type': <'refraction'>, 'id': <'effect_macos_bar_refraction'>, 'params': <{
            'tint': <0.0>, 'strength': <0.0>, 'rgb_fringing': <0.0>, 'gloss': <0.0>, 'specular_strength': <0.0>,
            'edge_shadow': <0.0>, 'edge_glow': <0.0>, 'shadow': <0.0>}>}>]>}""",
}

# Settings without a switch of their own.
ALSO = [Set(DOCK, 'dash-max-icon-size', 64, formerly=(52,)), Set(BLUR + '.dash-to-dock', 'style-dash-to-dock', 2),
        Set(BLUR + '.popup', 'style-popup', 2), Set(BLUR + '.appfolder', 'style-dialogs', 0)] + \
    [Set(f'{BLUR}.{part}', key, pipeline, formerly=formerly) for key in ('pipeline', 'pipeline-dark', 'pipeline-light')
     for part, pipeline, *formerly in (('panel', 'pipeline_macos_bar', 'pipeline_liquid_glass'),
                                       ('dash-to-dock', 'pipeline_liquid_glass'), ('popup', 'pipeline_macos_menu'))]
SKIP = ('glass-bar', 'glass-dock', 'glass-menus', 'dock-displays', 'dock-trash')     # as each person already has them


def add_glass():
    blur = settings(BLUR)
    kinds = blur.get_value('pipelines') if blur else None
    missing = [f"'{name}': {kind}" for name, kind in GLASS.items() if kinds and name not in kinds.keys()]
    if missing:
        remember(BLUR, 'pipelines')
        text = ', '.join([kinds.print_(False)[1:-1], *missing]).removeprefix(', ')
        blur.set_value('pipelines', GLib.Variant.parse(kinds.get_type(), '{' + text + '}', None, None))


def install():
    add_glass()
    for part in ALSO:
        if part.there and part.is_new():
            part.switch(True)
    for feature in FEATURES.values():
        for part in feature.parts:
            if feature.name not in SKIP and part.there and part.schema not in (MAC, SHELL) and part.is_new():
                part.switch(True)
    apply()


def main():
    command, names = (sys.argv[1:] or ['status'])[0], sys.argv[2:]
    unknown = [name for name in names if name not in FEATURES]
    if unknown:
        sys.exit(f'There is no {", ".join(unknown)}. There are: {", ".join(FEATURES)}')
    if command == 'install':
        install()
    elif command == 'status':
        for name, feature in FEATURES.items():
            print(f'{"on " if feature.is_on else "off" if feature.there else "-  "} {name:20} {feature.title}')
    elif command in ('on', 'off') and names:
        switch(names, command == 'on')
    else:
        sys.exit(__doc__)


if __name__ == '__main__':
    main()
