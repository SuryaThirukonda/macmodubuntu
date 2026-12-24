#!/usr/bin/env python3
"""suryaOS: switches for everything in this project. What each one does is in features.py."""
import json
import sys

import gi
gi.require_version('Gtk', '4.0')
gi.require_version('Adw', '1')
from gi.repository import Adw, Gdk, Gio, GLib, Gtk

import features
from features import DOCK, EXTENSIONS, FEATURES, HOME, MAC, MOTION, SECTIONS, SHELL, STATE, settings

APP = 'io.github.macmodubuntu.suryaOS'
OURS = (MOTION, 'blur-my-shell@aunetx', 'user-theme@gnome-shell-extensions.gcampax.github.com', 'logomenu@aryan_k', 'global-menu@unmade.space')
ACTIVE, ERROR, OUT_OF_DATE = 1, 3, 4                 # GNOME's numbers for the state of an extension
WIDGETS = HOME / '.local/share/mac-motion/widgets'
CSS = """
.badge { border-radius: 7px; color: white; padding: 5px; }
scale > value { opacity: 0.7; }
.key { border-radius: 7px; padding: 3px 9px; background: alpha(currentColor, 0.1); font-weight: 600; font-size: 0.9em; }
"""
PAGES = [                                           # section, title, icon, colour
    ('general', 'General', 'emblem-system-symbolic', '#8e8e93'),
    ('look', 'Appearance', 'applications-graphics-symbolic', '#1c1c1e'),
    ('glass', 'Glass', 'weather-fog-symbolic', '#32ade6'),
    ('motion', 'Motion', 'view-restore-symbolic', '#5856d6'),
    ('dock', 'Dock', 'view-more-horizontal-symbolic', '#0a84ff'),
    ('widgets', 'Widgets', 'view-app-grid-symbolic', '#ff9f0a'),
    ('keyboard', 'Keyboard', 'input-keyboard-symbolic', '#636366'),
]
SHORTCUTS = [
    ('Search', 'Super Space'), ('Mission Control', 'Super'), ('Switch apps', 'Super Tab'), ('Switch windows of one app', 'Super `'),
    ('Quit the app', 'Super Q'), ('Close the window', 'Super W'), ('Hide the app', 'Super H'), ('Minimize', 'Super M'),
    ('Full screen', 'Ctrl Super F'), ('Show the desktop', 'Super D'), ('Lock the screen', 'Ctrl Super Q'),
    ('Picture of the whole screen', 'Shift Super 3'), ('Picture of a part', 'Shift Super 4'),
]
GESTURES = [
    ('Mission Control', 'Swipe up with three fingers'), ('Windows of one app', 'Swipe down with three fingers'),
    ('Next desktop', 'Swipe sideways with three fingers'), ('Apps', 'Pinch with four fingers'), ('Show the desktop', 'Spread four fingers'),
]


# --- what is really running ------------------------------------------------------------------------

def running(uuid):
    """What GNOME knows about an extension: {} when it hasn't loaded it. None when GNOME doesn't answer."""
    try:
        reply = Gio.bus_get_sync(Gio.BusType.SESSION).call_sync(
            'org.gnome.Shell.Extensions', '/org/gnome/Shell/Extensions', 'org.gnome.Shell.Extensions', 'GetExtensionInfo',
            GLib.Variant('(s)', (uuid,)), None, Gio.DBusCallFlags.NONE, 2000, None)
        return reply.unpack()[0]
    except GLib.Error:
        return None


def installed_version():
    try:
        return json.loads((EXTENSIONS / MOTION / 'metadata.json').read_text()).get('version-name')
    except (OSError, ValueError):
        return None


def waiting():
    """Why a log out is needed, or None."""
    enabled = settings(SHELL)['enabled-extensions']
    for uuid in OURS:
        if uuid not in enabled or not (EXTENSIONS / uuid).exists():
            continue
        info = running(uuid)
        if info is None:
            return None
        if not info:
            return 'A new part starts after you log out and back in.'
        if uuid == MOTION and info.get('version-name') != installed_version():
            return 'The update starts after you log out and back in.'
    return None


def trouble():
    """Parts that GNOME could not start: [(name, message)]."""
    found = []
    for uuid in OURS:
        info = running(uuid) or {}
        if info.get('state') == ERROR:
            found.append((info.get('name', uuid), info.get('error') or 'It stopped with an error.'))
        elif info.get('state') == OUT_OF_DATE:
            found.append((info.get('name', uuid), 'It was not made for this version of GNOME.'))
    return found


def log_out():
    Gio.Subprocess.new(['gnome-session-quit', '--logout'], Gio.SubprocessFlags.NONE)


# --- the window ------------------------------------------------------------------------------------

class Window(Adw.ApplicationWindow):
    def __init__(self, app):
        super().__init__(application=app, title='suryaOS', default_width=880, default_height=640)
        self.set_size_request(360, 420)
        self.rows, self.busy = {}, False

        self.stack = Gtk.Stack(transition_type=Gtk.StackTransitionType.CROSSFADE, transition_duration=120)
        self.list = Gtk.ListBox(css_classes=['navigation-sidebar'])
        for name, title, icon, _color in PAGES:
            self.stack.add_named(getattr(self, f'page_{name}', lambda n=name: self.page(self.section(n)))(), name)
            line = Gtk.Box(spacing=10, margin_top=3, margin_bottom=3)
            line.append(Gtk.Image(icon_name=icon, pixel_size=16, valign=Gtk.Align.CENTER, css_classes=['badge', name]))
            line.append(Gtk.Label(label=title, xalign=0, ellipsize=3))
            row = Gtk.ListBoxRow(child=line)
            row.name, row.title = name, title
            self.list.append(row)

        side = Adw.ToolbarView(content=Gtk.ScrolledWindow(child=self.list, hscrollbar_policy=Gtk.PolicyType.NEVER))
        side.add_top_bar(Adw.HeaderBar())
        self.banner = Adw.Banner(button_label='Log Out…')
        self.banner.connect('button-clicked', lambda *_: self.banner_action())
        self.toasts = Adw.ToastOverlay(child=self.stack)
        main = Adw.ToolbarView(content=self.toasts)
        main.add_top_bar(Adw.HeaderBar())
        main.add_top_bar(self.banner)
        self.content = Adw.NavigationPage(title='General', child=main)
        self.split = Adw.NavigationSplitView(
            sidebar=Adw.NavigationPage(title='suryaOS', child=side), content=self.content, min_sidebar_width=220, max_sidebar_width=250)
        self.set_content(self.split)
        narrow = Adw.Breakpoint.new(Adw.BreakpointCondition.parse('max-width: 600sp'))
        narrow.add_setter(self.split, 'collapsed', True)
        self.add_breakpoint(narrow)
        self.list.connect('row-activated', lambda _l, row: self.show_page(row))
        self.list.connect('row-selected', lambda _l, row: row and self.show_page(row, False))
        self.list.select_row(self.list.get_row_at_index(0))

        for one in list(features._settings.values()):      # follow changes made elsewhere
            if one:
                one.connect('changed', lambda *_: self.later())
        self.connect('notify::is-active', lambda *_: self.refresh())
        self.refresh()

    # --- pieces ----------------------------------------------------------------------------------

    @staticmethod
    def page(*groups):
        page = Adw.PreferencesPage()
        for group in groups:
            page.add(group)
        return page

    def section(self, name, title='', note=''):
        group = Adw.PreferencesGroup(title=title, description=note)
        for feature in SECTIONS[name]:
            row = Adw.SwitchRow(title=feature.title, subtitle=feature.note)
            row.connect('notify::active', self.flipped, feature)
            self.rows[feature.name] = row
            group.add(row)
        return group

    @staticmethod
    def action(title, note, label, do, style=None):
        row = Adw.ActionRow(title=title, subtitle=note)
        button = Gtk.Button(label=label, valign=Gtk.Align.CENTER, css_classes=[style] if style else [])
        button.connect('clicked', lambda *_: do())
        row.add_suffix(button)
        return row

    # --- pages -----------------------------------------------------------------------------------

    def page_general(self):
        about = Adw.PreferencesGroup()
        head = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=6, margin_top=6, margin_bottom=6)
        head.append(Gtk.Image(icon_name=APP, pixel_size=96))
        head.append(Gtk.Label(label='suryaOS', css_classes=['title-1']))
        head.append(Gtk.Label(label=f'Version {installed_version() or "unknown"}', css_classes=['dim-label']))
        about.add(head)

        group = Adw.PreferencesGroup()
        self.all = Adw.SwitchRow(title='suryaOS', subtitle='Off turns every switch off and brings Ubuntu’s own desktop back.')
        self.all.connect('notify::active', self.flip_all)
        group.add(self.all)
        self.state = Adw.ActionRow(title='Status')
        group.add(self.state)
        self.troubles = Adw.PreferencesGroup(title='Parts that did not start', visible=False)
        self.trouble_rows = []

        end = Adw.PreferencesGroup()
        repo = STATE / 'folder'
        command = f'{repo.read_text().strip()}/uninstall.sh' if repo.exists() else './uninstall.sh'
        end.add(self.action('Uninstall', f'Run {command} in a terminal.', 'Copy',
                            lambda: (self.get_clipboard().set(command), self.say('Copied. Paste it into a terminal.'))))
        return self.page(about, group, self.troubles, end)

    def page_dock(self):
        group = Adw.PreferencesGroup()
        row = Adw.ActionRow(title='Icon size')
        self.size = Gtk.Scale.new_with_range(Gtk.Orientation.HORIZONTAL, 32, 96, 8)
        self.size.set_hexpand(True)
        self.size.set_valign(Gtk.Align.CENTER)
        self.size.set_size_request(220, -1)
        self.size.set_draw_value(True)
        self.size.set_value_pos(Gtk.PositionType.RIGHT)
        self.size.connect('value-changed', self.resize)
        row.add_suffix(self.size)
        group.add(row)
        return self.page(self.section('dock'), group)

    def page_widgets(self):
        more = Adw.PreferencesGroup()
        self.edit = self.action('Choose widgets', 'Add, move and remove them on the desktop.', 'Edit Widgets…', self.edit_widgets, 'suggested-action')
        more.add(self.edit)
        more.add(self.action('Start over', 'Clock, calendar and weather, at the top left.', 'Reset', self.reset_widgets))
        own = Adw.PreferencesGroup(title='Your own', description='A widget is one file. Put it in this folder and it is in the gallery at once. '
                                   'In Claude Code, the skill “build-widget” writes them for you: “build a widget that shows …”.')
        own.add(self.action('Widget folder', str(WIDGETS).replace(str(HOME), '~'), 'Open', self.open_folder))
        return self.page(self.section('widgets'), more, own)

    def page_keyboard(self):
        def table(title, lines, note=''):
            group = Adw.PreferencesGroup(title=title, description=note)
            for what, how in lines:
                row = Adw.ActionRow(title=what)
                keys = Gtk.Box(spacing=5, valign=Gtk.Align.CENTER)
                for key in how.split() if title == 'Shortcuts' else [how]:
                    keys.append(Gtk.Label(label=key, css_classes=['key'] if title == 'Shortcuts' else ['dim-label']))
                row.add_suffix(keys)
                group.add(row)
            return group
        return self.page(self.section('keyboard'), table('Shortcuts', SHORTCUTS), table('Gestures', GESTURES))

    # --- actions ---------------------------------------------------------------------------------

    def show_page(self, row, open_it=True):
        self.stack.set_visible_child_name(row.name)
        self.content.set_title(row.title)
        if open_it:
            self.split.set_show_content(True)

    def say(self, text):
        self.toasts.add_toast(Adw.Toast(title=text, timeout=3))

    def flipped(self, row, _p, feature):
        if self.busy:
            return
        features.switch([feature.name], row.get_active())
        if feature.later:
            self.say('Apps that are open change when you open them again.')
        self.look_again()

    def flip_all(self, row, _p):
        if self.busy:
            return
        kept = STATE / 'switched-off'
        if row.get_active():
            names = kept.read_text().split() if kept.exists() else list(FEATURES)
            kept.unlink(missing_ok=True)
        else:
            names = [name for name, feature in FEATURES.items() if feature.is_on]
            STATE.mkdir(parents=True, exist_ok=True)
            kept.write_text('\n'.join(names))
        features.switch(names, row.get_active())
        self.look_again()

    def look_again(self):
        """Asks for a log out when what was just switched can't start without one."""
        before = self.reason
        GLib.timeout_add(900, lambda: (self.refresh(), self.reason and not before and self.ask_log_out(), False)[-1])

    def ask_log_out(self):
        dialog = Adw.AlertDialog(heading='Log out to finish?', body=f'{self.reason} Save your work first: your apps will close.')
        dialog.add_response('later', 'Later')
        dialog.add_response('now', 'Log Out…')
        dialog.set_response_appearance('now', Adw.ResponseAppearance.SUGGESTED)
        dialog.set_default_response('now')
        dialog.set_close_response('later')
        dialog.connect('response', lambda _d, answer: answer == 'now' and log_out())
        dialog.present(self)

    def resize(self, scale):
        if not self.busy and scale.get_value() != settings(DOCK)['dash-max-icon-size']:
            features.remember(DOCK, 'dash-max-icon-size')
            settings(DOCK)['dash-max-icon-size'] = int(scale.get_value())

    def edit_widgets(self):
        settings(MAC)['edit-widgets'] = True

    def reset_widgets(self):
        old = settings(MAC)['desktop-widgets']
        settings(MAC).reset('desktop-widgets')
        toast = Adw.Toast(title='The first widgets are back.', button_label='Undo')
        toast.connect('button-clicked', lambda *_: settings(MAC).set_string('desktop-widgets', old))
        self.toasts.add_toast(toast)

    def open_folder(self):
        WIDGETS.mkdir(parents=True, exist_ok=True)
        Gtk.FileLauncher.new(Gio.File.new_for_path(str(WIDGETS))).launch(self, None, None)

    def banner_action(self):
        if settings(SHELL)['disable-user-extensions']:
            settings(SHELL)['disable-user-extensions'] = False
            features.apply()
            self.look_again()
        else:
            log_out()

    # --- showing how things are --------------------------------------------------------------------

    def later(self):
        if not getattr(self, 'soon', 0):
            self.soon = GLib.timeout_add(120, lambda: (setattr(self, 'soon', 0), self.refresh(), False)[-1])

    def refresh(self):
        self.busy = True
        for name, row in self.rows.items():
            row.set_sensitive(FEATURES[name].there)
            row.set_active(FEATURES[name].is_on)
        self.all.set_active(any(feature.is_on for feature in FEATURES.values()))
        if settings(DOCK):
            self.size.set_value(settings(DOCK)['dash-max-icon-size'])
        self.busy = False

        blocked = settings(SHELL)['disable-user-extensions']
        self.reason = None if blocked else waiting()
        found = [] if blocked else trouble()
        self.banner.set_title('GNOME has switched all extensions off, as it does after a crash.' if blocked else self.reason or '')
        self.banner.set_button_label('Turn On' if blocked else 'Log Out…')
        self.banner.set_revealed(bool(blocked or self.reason))
        self.state.set_subtitle('Switched off by GNOME' if blocked else self.reason or
                                (f'{len(found)} part{"s" if len(found) > 1 else ""} did not start' if found else 'Everything is running.'))
        self.edit.set_sensitive(FEATURES['widgets'].is_on and not self.reason and not blocked)
        for row in self.trouble_rows:
            self.troubles.remove(row)
        self.trouble_rows = [Adw.ActionRow(title=name, subtitle=GLib.markup_escape_text(message)) for name, message in found]
        for row in self.trouble_rows:
            self.troubles.add(row)
        self.troubles.set_visible(bool(found))


class App(Adw.Application):
    def __init__(self):
        super().__init__(application_id=APP)

    def do_startup(self):
        Adw.Application.do_startup(self)
        style = Gtk.CssProvider()
        style.load_from_string(CSS + ''.join(f'.badge.{name} {{ background: {color}; }}\n' for name, _t, _i, color in PAGES))
        Gtk.StyleContext.add_provider_for_display(Gdk.Display.get_default(), style, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION)

    def do_activate(self):
        window = self.props.active_window or Window(self)
        window.present()


if __name__ == '__main__':
    GLib.set_application_name('suryaOS')
    GLib.set_prgname(APP)
    sys.exit(App().run(sys.argv))
