# macmodubuntu

Makes Ubuntu 26.04 (GNOME 50) look and move like macOS: liquid glass, a Mac menu bar and dock, a control center,
notification center, Mission Control with touchpad gestures, desktop widgets, genie minimize, and a Spotlight-style
search that can also ask Claude. An app called suryaOS switches each part on and off.

It changes only your own account, needs no `sudo` to install, and has an undo script.

[![The desktop, with search open](docs/search.jpg)](docs/demo.mp4)

**[Watch the demo video](docs/demo.mp4)** (recorded with version 1, before widgets and suryaOS; the Claude answers in it are samples)

![Mission Control: windows spread out, then another desktop](docs/motion.gif)

| Control center | Notification center |
| --- | --- |
| ![Control center](docs/control-center.jpg) | ![Notification center](docs/notification-center.jpg) |
| **Mission Control** | **Apps** |
| ![Mission Control](docs/mission-control.jpg) | ![Apps](docs/apps.jpg) |
| **Widgets** | **suryaOS** |
| ![Widgets and their gallery](docs/widgets.jpg) | ![The suryaOS app](docs/suryaos.jpg) |

## What you need

- Ubuntu 26.04 with its standard desktop (GNOME Shell 50 and the Ubuntu Dock). The installer checks this and stops if
  it doesn't match.
- An internet connection for the first install, about 200 MB of free space, and a couple of minutes.

## Install

1. Install the tools the setup uses:

   ```bash
   sudo apt install git curl unzip sassc libxml2-utils libgio-2.0-dev-bin libglib2.0-bin dconf-cli tinysparql python3-gi python3-pil gir1.2-gdkpixbuf-2.0 gir1.2-adw-1
   ```

2. Get this project. Keep the folder afterwards: updating and undoing run from it.

   ```bash
   git clone https://github.com/SuryaThirukonda/macmodubuntu.git
   ```

3. Run the installer:

   ```bash
   ./macmodubuntu/install.sh
   ```

4. **Log out and back in.** GNOME only finds new extensions when you log in.

### What the installer does

- Builds the [MacTahoe](https://github.com/vinceliuice/MacTahoe-gtk-theme) theme and
  [icons](https://github.com/vinceliuice/MacTahoe-icon-theme) from fixed versions into your home folder.
- Downloads four extensions from extensions.gnome.org, in fixed versions, and checks each file against a known checksum.
  Any of them you already have are left as they are.
- Adds this project's own extension, Mac Motion, and the suryaOS app.
- Adjusts sizes, corners and app icons, and changes theme, dock, glass and shortcut settings.
- Writes down every setting it changes and every file it adds, in `~/.local/share/macmodubuntu`, so the undo script can
  put them back.

## Update

```bash
cd macmodubuntu && git pull && ./install.sh
```

Then log out and back in. What you switched off in suryaOS stays off. Run `./install.sh` again after adding new apps, too,
so their icons get the same shape.

## Undo

```bash
./macmodubuntu/uninstall.sh
```

Then log out and back in. Your earlier settings return, and the added files go to the Trash. Two things stay, in case you
come back: where your widgets were, and widgets you made yourself (`~/.local/share/mac-motion/widgets`).

### If the desktop doesn't start properly

Press `Ctrl+Alt+F3`, log in there, and switch all extensions off:

```bash
gsettings set org.gnome.shell disable-user-extensions true
```

Press `Ctrl+Alt+F2` or `Ctrl+Alt+F1` to go back and log in again. Then run the undo script. To allow extensions again,
run the same command with `false`.

## suryaOS

Open suryaOS from the dock's Apps or from search. It has a switch for every part: motion, glass, look, dock, widgets and
shortcuts. Changes happen right away; it asks you to log out and back in only when an update needs that. The main switch
turns the whole Mac look off, and on again as you had it.

It also works in a terminal: `python3 ~/.local/share/suryaos/features.py status`, `on NAME` or `off NAME`.

Everything stays as you set it after a restart.

## Widgets

Right-click a widget and choose "Edit Widgets", or open the notification center and click "Edit Widgets". Click one in the
gallery to add it. Drag widgets to move them; right-click one for its size and options.

It comes with activity (processor, memory, disk), batteries, calendar, clock and world clock, music, notes, photos and
weather. Weather comes from the services GNOME Weather uses, only for the city you choose.

**Make your own.** A widget is one JavaScript file in `~/.local/share/mac-motion/widgets`. It appears in the gallery within a
second, without logging out. This project includes a [Claude Code](https://code.claude.com/docs) skill for it: start `claude`
in this folder and ask, for example, "build me a widget that counts down to my exam". It knows the building blocks
([kit.md](.claude/skills/build-widget/references/kit.md)) and checks its work in a hidden desktop before you see it. A widget
runs as part of the desktop, so only add files you trust.

## Using it

| Press or click | What happens |
| --- | --- |
| `Super+Space`, or the magnifier in the bar | Search: apps, files, sums, units, commands, copied text |
| `Ctrl+1` to `Ctrl+4` in search | Only apps, files, commands or copied text |
| `Tab` in search | Ask Claude what you typed |
| `Super`, or three fingers up | Mission Control. Drag windows onto another desktop, or start typing to search |
| Three fingers down, or a click on the front app in the dock | That app's windows |
| Three fingers sideways | The next desktop |
| Pinch with four fingers, or spread them | All apps, or the desktop |
| `Super+Q`, `Super+W`, `Super+M`, `Super+H` | Quit, close, minimize, hide |
| `Ctrl+Super+F`, `Ctrl+Super+Q` | Full screen, lock |
| `Shift+Super+3`, `Shift+Super+4` | Picture of the screen, or of a part of it |
| `Super+A`, or the last dock icon | All apps |
| `Super+V`, or the clock | Notification center |
| The icons at the right of the bar | Control center |
| Yellow button | Minimize into the dock |

GNOME uses `Super+Space` to switch keyboard layouts. The installer frees it for search, so if you use several layouts,
choose another shortcut for switching in Settings → Keyboard.

**Power Saver.** The glass switches itself off in Power Saver mode to save battery. The same panels then turn solid.

**Accent colour.** Blue, as in the pictures, is in Settings → Appearance.

**Font.** Apple's SF Pro font is not included, because its licence doesn't allow sharing it. If SF Pro Text is already
installed, it is used. Otherwise Inter is used if you have it, or your font stays as it is.

## What it costs

Measured on one laptop (Ryzen AI 7 PRO 350 with its built-in graphics, two 1920×1080 displays, the three starting widgets), for the
desktop's own process:

| | Plain Ubuntu | With everything on |
| --- | --- | --- |
| Memory | 143 MB | 267 MB |
| Graphics memory | 227 MB | 349 MB |
| Processor at rest | 1–2% of one core | 3–5% of one core |
| Processor while Mission Control or the overview moves | 13% of one core | 56% of one core |
| Graphics while it moves | 4% | 25% |
| Frames per second while a window is dragged | 60 | 60 |

The glass costs the most. Without it, memory goes down to 182 MB and the other numbers come close to plain Ubuntu's. You can
switch it off in suryaOS, and Power Saver does it by itself. Installed, everything takes about 145 MB of disk space.

## Search and your privacy

- Apps, files, sums and copied text are handled on your computer. Files are found by name, using GNOME's own file index.
- Copied text is kept in memory only, and is cleared when you lock the screen or log out.
- Nothing is sent to Claude until you press `Tab` or choose "Ask Claude". Then only your question is sent, through the
  [Claude Code](https://code.claude.com/docs) command, with your own account. It gets no tools and no access to your
  files. This part is optional: it needs Claude Code installed and signed in (`claude auth login`).

## Known gaps

- Mission Control leaves out minimized windows, as on a Mac. The view of one app's windows shows them.
- Desktops can't be put in another order.
- The notification center doesn't open with a two-finger swipe from the edge of the touchpad.
- Of the app windows, only Files is see-through.
- Quick Look with the space bar in Files needs `sudo apt install gnome-sushi`.
- The menus in the bar come from another extension, and many apps don't offer their full menus to it.
- Only the dark look is set up.
- GNOME changes its insides with each version, so this will not work on GNOME 51 without an update.

## Credits

- [MacTahoe GTK theme](https://github.com/vinceliuice/MacTahoe-gtk-theme) and
  [MacTahoe icon theme](https://github.com/vinceliuice/MacTahoe-icon-theme) by Vince Liuice
- [Blur my Shell](https://github.com/aunetx/blur-my-shell) by aunetx, which draws the glass
- [Logo Menu](https://github.com/Aryan20/Logomenu) by Aryan Kaushik, and
  [Orbit Global Menu](https://github.com/Unmade760/orbit-global-menu)
- [User Themes](https://gitlab.gnome.org/GNOME/gnome-shell-extensions) by the GNOME Project
- The symbols in `tweaks/icons` are by the [GNOME Project](https://www.gnome.org): most from the Adwaita icon theme
  (LGPL-3.0 or CC-BY-SA-3.0), four from GNOME Shell (GPL-2.0-or-later)
- The wallpaper in the pictures is "Big Dipper" by Hajime Mizuno, from Ubuntu's wallpaper set (CC-BY-SA-4.0)

The theme, icons and other extensions are downloaded from their own homes during the install, under their own licences.

## Licence

[GPL-3.0-or-later](LICENSE), except the symbols and wallpaper credited above.

This is a hobby project. It is not made, endorsed or supported by Apple, Canonical or Anthropic. macOS, Spotlight and
Mission Control are trademarks of Apple Inc.
