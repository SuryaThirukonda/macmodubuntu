#!/bin/bash
# Makes GNOME 50 on Ubuntu 26.04 look and move like macOS. Only your own account is changed: no sudo.
#   ./install.sh       install, or update after "git pull" or after adding new apps
#   ./uninstall.sh     put everything back
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
. "$here/common.sh"

# Fixed versions, so everyone gets the files this was tested with.
gtk_theme=1e45e19f510edb8cde18fa84d6cd5319f60b086b
icon_theme=839848b9a8a38a92a6936e30c4abe35cc6f2546d
downloads='blur-my-shell@aunetx 80 7e4a3474bc8a4771abab1c13c2e1c6db6e73ece532ee00714042f39ec94bde4e
user-theme@gnome-shell-extensions.gcampax.github.com 79 d002bcd7d5bf780b1b943fa3617d4bc067a2174be576ec5438fcb76467390c05
logomenu@aryan_k 45 78e6507d9aa033a17e7e2997ac5a1190b327b97ba019a313f1a9285854753ed2
global-menu@unmade.space 5 d74de95ddee17eb79c792d4d96a48c0cdb9936b25ee22fc2dbb156281dc43261'

# --- 1. can this work here? ------------------------------------------------------------------------
[ "$(id -u)" != 0 ] || stop "Run this as yourself, not with sudo."
version=$(gnome-shell --version 2>/dev/null | grep -oE '[0-9]+' | head -1 || true)
[ "$version" = 50 ] || stop "This needs GNOME 50 (Ubuntu 26.04). Found: ${version:-no GNOME Shell}."
[ -d /usr/share/gnome-shell/extensions/ubuntu-dock@ubuntu.com ] || stop "This needs the Ubuntu Dock, which comes with Ubuntu's own desktop."
missing=
need() { command -v "$1" > /dev/null || missing="$missing $2"; }
need curl curl; need unzip unzip; need dconf dconf-cli; need glib-compile-schemas libglib2.0-bin; need tinysparql tinysparql
if [ ! -d "$HOME/.themes/MacTahoe-Dark" ]; then        # only for building the theme
    need git git; need sassc sassc; need xmllint libxml2-utils; need glib-compile-resources libgio-2.0-dev-bin
fi
python3 -c 'import gi, PIL; gi.require_version("GdkPixbuf", "2.0")' 2> /dev/null || missing="$missing python3-gi python3-pil gir1.2-gdkpixbuf-2.0"
[ -z "$missing" ] || stop "Some tools are missing. Run this, then start again:

    sudo apt install$missing"

work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
mkdir -p "$state" "$extensions" "$icons" "$HOME/.themes" "$HOME/.config"
touch "$state/files" "$state/extensions"
# Notes a file or folder as ours before it is made, so a half-finished install can still be undone.
ours() { grep -qxF -- "$1" "$state/files" || echo "$1" >> "$state/files"; }

# --- 2. files --------------------------------------------------------------------------------------
if [ ! -d "$HOME/.themes/MacTahoe-Dark" ]; then
    say "Theme (MacTahoe)"
    git init -q "$work/gtk"
    git -C "$work/gtk" fetch -q --depth 1 https://github.com/vinceliuice/MacTahoe-gtk-theme.git $gtk_theme
    git -C "$work/gtk" checkout -q FETCH_HEAD
    mkdir "$work/home"
    # Its installer runs against an empty home folder, so it cannot touch anything else. It needs TERM.
    (cd "$work/gtk" && HOME=$work/home TERM=${TERM:-xterm-256color} ./install.sh -c dark -o normal -l --shell -i apple < /dev/null > "$work/theme.log" 2>&1) || true
    [ -f "$work/home/.themes/MacTahoe-Dark/gnome-shell/gnome-shell.css" ] || { tail -20 "$work/theme.log"; stop "The theme did not build."; }
    ours "$HOME/.themes/MacTahoe-Dark"
    cp -r "$work/home/.themes/MacTahoe-Dark" "$HOME/.themes/"

    # Newer apps read their look from this folder. Your own files there are kept aside.
    gtk4=$HOME/.config/gtk-4.0
    mkdir -p "$gtk4" "$state/gtk-4.0"
    for name in assets windows-assets gtk-Dark.css gtk-Light.css gtk.css gtk-dark.css; do
        if [ -e "$gtk4/$name" ] || [ -L "$gtk4/$name" ]; then mv "$gtk4/$name" "$state/gtk-4.0/"; fi
        ours "$gtk4/$name"
    done
    cp -r "$work/home/.config/gtk-4.0"/{assets,windows-assets,gtk-Dark.css,gtk-Light.css} "$gtk4/"
    ln -s gtk-Dark.css "$gtk4/gtk.css"
    ln -s gtk-Dark.css "$gtk4/gtk-dark.css"
fi

if [ ! -d "$icons/MacTahoe-dark" ]; then
    say "Icons (MacTahoe)"
    git init -q "$work/icons"
    git -C "$work/icons" fetch -q --depth 1 https://github.com/vinceliuice/MacTahoe-icon-theme.git $icon_theme
    git -C "$work/icons" checkout -q FETCH_HEAD
    for name in MacTahoe MacTahoe-dark MacTahoe-light; do ours "$icons/$name"; done
    (cd "$work/icons" && ./install.sh -d "$icons" < /dev/null > "$work/icons.log" 2>&1) || { tail -20 "$work/icons.log"; stop "The icons did not install."; }
fi

say "Extensions"
while read -r id number sum; do
    if [ ! -d "$extensions/$id" ]; then
        zip=$work/$id.zip
        curl -fsSL -o "$zip" "https://extensions.gnome.org/extension-data/${id/@/}.v$number.shell-extension.zip"
        echo "$sum  $zip" | sha256sum -c --quiet - || stop "The download of $id is not the expected file. Nothing was installed from it."
        ours "$extensions/$id"
        mkdir "$extensions/$id"
        unzip -q "$zip" -d "$extensions/$id"
        if [ -d "$extensions/$id/schemas" ]; then glib-compile-schemas "$extensions/$id/schemas"; fi
        echo "  $id"
    fi
done <<< "$downloads"
ours "$extensions/$motion"
new=$extensions/.$motion.new
rm -rf -- "$new"
cp -r "$here/extension/$motion" "$new"
glib-compile-schemas "$new/schemas"
rm -rf -- "${extensions:?}/$motion"
mv "$new" "$extensions/$motion"
echo "  $motion"

# --- 3. settings -----------------------------------------------------------------------------------
say "Settings"
write() {   # remembers the first value it replaces, then writes the new one
    grep -qF -- "$1	" "$state/settings" 2> /dev/null || printf '%s\t%s\n' "$1" "$(dconf read "$1")" >> "$state/settings"
    dconf write "$1" "$2"
}
desktop=/org/gnome/desktop
write $desktop/interface/gtk-theme "'MacTahoe-Dark'"
write $desktop/interface/icon-theme "'MacTahoe-dark'"
write $desktop/interface/color-scheme "'prefer-dark'"
write $desktop/wm/preferences/button-layout "'close,minimize,maximize:'"
write /org/gnome/shell/extensions/user-theme/name "'MacTahoe-Dark'"
write $dock/dock-position "'BOTTOM'"
write $dock/extend-height false
write $dock/dash-max-icon-size 52
write $dock/dock-fixed false

# Blur my Shell: clear glass for the bar and the dock, and darker glass for menus so text stays readable.
pipelines=$(gsettings --schemadir "$extensions/blur-my-shell@aunetx/schemas" get org.gnome.shell.extensions.blur-my-shell pipelines)
case $pipelines in
    *pipeline_macos_menu*) ;;
    *\}) write $glass/pipelines "${pipelines%\}}, 'pipeline_macos_menu': {'name': <'macOS Menu Glass'>, 'effects': <[<{'type': <'luminosity'>, 'id': <'effect_macos_menu_luminosity'>, 'params': <{'saturation_multiplicator': <1.3>}>}>, <{'type': <'refraction'>, 'id': <'effect_macos_menu_refraction'>, 'params': <{'blur_radius': <26.0>, 'tint': <0.55>, 'tint_color': <(0.11, 0.11, 0.12, 1.0)>}>}>, <{'type': <'noise'>, 'id': <'effect_macos_menu_noise'>, 'params': <{'noise': <0.05>}>}>]>}}" ;;
esac
for key in pipeline pipeline-dark pipeline-light; do
    write $glass/panel/$key "'pipeline_liquid_glass'"
    write $glass/dash-to-dock/$key "'pipeline_liquid_glass'"
    write $glass/popup/$key "'pipeline_macos_menu'"
done
write $glass/dash-to-dock/style-dash-to-dock 2
write $glass/popup/style-popup 2
write $glass/appfolder/style-dialogs 0

# Search opens with Super+Space, which GNOME uses to switch keyboard layouts.
layouts=$desktop/wm/keybindings/switch-input-source
grep -qF -- "$layouts	" "$state/settings" || printf '%s\t%s\n' "$layouts" "$(dconf read $layouts)" >> "$state/settings"
list_edit remove org.gnome.desktop.wm.keybindings switch-input-source '<Super>space'

# --- 4. sizes, corners, app icons and font ---------------------------------------------------------
say "Sizes and icons"
"$here/tweaks/apply.sh"

# --- 5. switch it on -------------------------------------------------------------------------------
for id in $(cut -d' ' -f1 <<< "$downloads") $motion; do
    gsettings get org.gnome.shell enabled-extensions | grep -qF "'$id'" || echo "$id" >> "$state/extensions"
    list_edit remove org.gnome.shell disabled-extensions "$id"
    list_edit add org.gnome.shell enabled-extensions "$id"
done
say "Done. Log out and back in to start it."
echo "To go back: $here/uninstall.sh"
