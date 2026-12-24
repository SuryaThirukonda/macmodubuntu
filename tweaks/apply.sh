#!/bin/bash
# Fixes on top of the MacTahoe-Dark theme: solid icons and one-piece tiles in quick settings, a thinner
# top bar, one scale for corners and spacing, and one shape and size for app icons.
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
    if live && [ -f "$saved/fonts" ]; then        # written by version 1; suryaos/features.py does the font now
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
    # On a first install no theme was chosen yet, so there is no name to write back.
    trap 'gsettings set org.gnome.desktop.interface icon-theme "$theme"
        if [ -n "$name" ]; then dconf write /org/gnome/shell/extensions/user-theme/name "$name"; else dconf reset /org/gnome/shell/extensions/user-theme/name; fi' EXIT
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
launcher=.themes/MacTahoe-Dark/gnome-shell/assets/view-app-grid.svg
logos=$(cd "$here/logos" && ls)

# Save every file about to change, and note every file about to be added.
{ echo "$symbols"; echo $css; echo $launcher; for file in $gtk4 $gtk3; do if [ -f $file ]; then echo $file; fi; done
  { while IFS=$'\t' read -r kind from to; do
        if [ "$kind" = icon ]; then echo "$apps/$from"; else echo ".local/share/applications/$(basename "$from")"; fi
    done < "$saved/plan"
    echo "$logos" | sed "s|^|$apps/|"
  } | sort -u | while read -r file; do
      if [ -e "$file" ] || [ -L "$file" ]; then echo "$file"; else echo "$file" >> "$saved/created"; fi
  done
} > "$saved/list"
tar -cf "$saved/originals.tar" -T "$saved/list"

while read -r file; do cp --remove-destination "$here/icons/$(basename "$file")" "$file"; done <<< "$symbols"
cp --remove-destination "$here/logos/view-app-grid.svg" $launcher
while IFS=$'\t' read -r kind from to; do
    case $kind in
        icon) case $to in /*) cp --remove-destination "$to" "$apps/$from" ;; *) ln -sfn "$to" "$apps/$from" ;; esac ;;
        entry) new=$(sed "0,/^Icon=.*/s||Icon=$to|" "$from"); printf '%s\n' "$new" > ".local/share/applications/$(basename "$from")" ;;
    esac
done < "$saved/plan"
while read -r logo; do cp --remove-destination "$here/logos/$logo" "$apps/$logo"; done <<< "$logos"
echo "$(echo "$symbols" | wc -l) system icons and $(cut -f3 "$saved/plan" | sort -u | wc -l) app icons matched."

cat "$here/tiles.css" "$here/bar.css" "$here/shape.css" "$here/solid.css" >> $css
for file in $gtk4 $gtk3; do
    [ -f $file ] || continue
    sed -i -E '/radius/s/\b24px\b/26px/g' $file     # window corners
    # The theme lets 4% of what is behind a window through, unblurred, which looks like dirt. Solid is cleaner.
    sed -i '/^\.background, \.background\.view {$/,/^}/s/color-mix(in srgb, @window_bg_color 96%, transparent)/@window_bg_color/' $file
    [ $file = $gtk3 ] || cat "$here/windows.css" >> $file
done
reload
echo "Done. Undo with: $here/apply.sh --undo"
