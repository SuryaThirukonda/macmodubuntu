#!/bin/bash
# Fixes on top of the MacTahoe-Dark theme: solid icons and one-piece tiles in quick settings, a thinner
# top bar, SF Pro Text if you have it, one scale for corners and spacing, and one shape and size for app icons.
#   ./apply.sh          put them in place (safe to run again: after editing a file here, or installing an app)
#   ./apply.sh --undo   go back to how it was before
# Set TARGET to work on another home folder; then the running desktop is left alone.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
target=${TARGET:-${HOME:?}}
icons=.local/share/icons                          # MacTahoe-dark borrows most folders from MacTahoe
css=.themes/MacTahoe-Dark/gnome-shell/gnome-shell.css
gtk4=.config/gtk-4.0/gtk-Dark.css
gtk3=.themes/MacTahoe-Dark/gtk-3.0/gtk.css
saved=$target/.local/share/mac-tweaks             # what was there before
fonts='/org/gnome/desktop/interface/font-name
/org/gnome/desktop/interface/document-font-name
/org/gnome/desktop/wm/preferences/titlebar-font'
live() { [ "$target" = "$HOME" ]; }

undo() {
    if [ -f "$saved/created" ]; then              # only files this script added, listed one by one
        while read -r file; do rm -f -- "${target:?}/${file:?}"; done < "$saved/created"
        rm -- "${saved:?}/created"
    fi
    if [ -f "$saved/originals.tar" ]; then
        tar -xf "$saved/originals.tar" -C "$target" --unlink-first
        rm -- "${saved:?}/originals.tar"
    fi
    if live && [ -f "$saved/fonts" ]; then
        while IFS=$'\t' read -r key value; do
            if [ -n "$value" ]; then dconf write "$key" "$value"; else dconf reset "$key"; fi
        done < "$saved/fonts"
        rm -- "${saved:?}/fonts"
    fi
}

reload() {   # make the running desktop read the files again
    live || return 0
    theme=$(gsettings get org.gnome.desktop.interface icon-theme)
    name=$(dconf read /org/gnome/shell/extensions/user-theme/name)
    trap 'gsettings set org.gnome.desktop.interface icon-theme "$theme"; dconf write /org/gnome/shell/extensions/user-theme/name "$name"' EXIT
    gsettings set org.gnome.desktop.interface icon-theme MacTahoe
    dconf write /org/gnome/shell/extensions/user-theme/name "''"
    sleep 1
}

cd "$target"
if [ ! -f $css ] || [ ! -d $icons/MacTahoe-dark/status ]; then echo "The MacTahoe-Dark theme is not installed here."; exit 1; fi
if [ -n "$(find "$here/icons" -name '*.svg' -size -60c)" ]; then echo "Some icon files are empty; nothing was changed."; exit 1; fi
if [ -f "$saved/icons.tar" ]; then echo "An older version of these tweaks is in place; undo it with that version first."; exit 1; fi
undo
if [ "${1:-}" = --undo ]; then
    reload; echo "Back to how it was."; exit
fi

mkdir -p "$saved" .local/share/applications
symbols=$(cd "$here/icons" && for icon in *.svg; do
    (cd "$target" && find $icons/MacTahoe-dark/{status,actions} $icons/MacTahoe/{status,actions} -name "$icon" \( -type f -o -type l \))
done)
python3 "$here/app-icons.py" "$target" "$saved/plan"
apps=$icons/MacTahoe/apps/scalable

# Save every file about to change, and note every file about to be added.
{ echo "$symbols"; echo $css; for file in $gtk4 $gtk3; do if [ -f $file ]; then echo $file; fi; done
  while IFS=$'\t' read -r kind from to; do
      if [ "$kind" = icon ]; then file=$apps/$from; else file=.local/share/applications/$(basename "$from"); fi
      if [ -e "$file" ] || [ -L "$file" ]; then echo "$file"; else echo "$file" >> "$saved/created"; fi
  done < "$saved/plan"
} > "$saved/list"
tar -cf "$saved/originals.tar" -T "$saved/list"

while read -r file; do cp --remove-destination "$here/icons/$(basename "$file")" "$file"; done <<< "$symbols"
while IFS=$'\t' read -r kind from to; do
    case $kind in
        icon) case $to in /*) cp --remove-destination "$to" "$apps/$from" ;; *) ln -sfn "$to" "$apps/$from" ;; esac ;;
        entry) new=$(sed "0,/^Icon=.*/s||Icon=$to|" "$from"); printf '%s\n' "$new" > ".local/share/applications/$(basename "$from")" ;;
    esac
done < "$saved/plan"
echo "$(echo "$symbols" | wc -l) system icons and $(cut -f3 "$saved/plan" | sort -u | wc -l) app icons matched."

cat "$here/tiles.css" "$here/bar.css" "$here/shape.css" "$here/solid.css" >> $css
for file in $gtk4 $gtk3; do
    [ -f $file ] || continue
    sed -i -E '/radius/s/\b24px\b/26px/g' $file     # window corners
    [ $file = $gtk3 ] || cat "$here/windows.css" >> $file
done
if live; then
    for key in $fonts; do printf '%s\t%s\n' "$key" "$(dconf read "$key")"; done > "$saved/fonts"
    # Apple's licence does not allow passing its font on, so it is only used where it is already installed.
    font=
    for name in 'SF Pro Text' Inter; do
        if [ -z "$font" ] && [ -n "$(fc-list "$name")" ]; then font=$name; fi
    done
    if [ -n "$font" ]; then
        dconf write /org/gnome/desktop/interface/font-name "'$font 11'"
        dconf write /org/gnome/desktop/interface/document-font-name "'$font 11'"
        dconf write /org/gnome/desktop/wm/preferences/titlebar-font "'$font Semi-Bold 11'"
    fi
    echo "Font: ${font:-left as it was}."
fi
reload
echo "Done. Undo with: $here/apply.sh --undo"
