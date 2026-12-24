#!/bin/bash
# Puts back what install.sh changed. Added files go to the Trash, not away for good.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
. "$here/common.sh"
[ -d "$state" ] || stop "Nothing to undo: $state is not there."

if [ -f "$state/extensions" ]; then
    while read -r id; do list_edit remove org.gnome.shell enabled-extensions "$id"; done < "$state/extensions"
fi
if [ -d "$HOME/.themes/MacTahoe-Dark" ]; then "$here/tweaks/apply.sh" --undo; fi
if [ -f "$state/settings" ]; then
    while IFS=$'\t' read -r key value; do
        if [ -n "$value" ]; then dconf write "$key" "$value"; else dconf reset "$key"; fi
    done < "$state/settings"
fi
if [ -f "$state/files" ]; then
    while read -r file; do
        case $file in "$HOME"/?*) ;; *) stop "Unexpected line in $state/files: $file" ;; esac
        if [ -e "$file" ] || [ -L "$file" ]; then gio trash "$file"; fi
    done < "$state/files"
fi
if [ -d "$state/gtk-4.0" ]; then
    find "$state/gtk-4.0" -mindepth 1 -maxdepth 1 -exec mv -t "$HOME/.config/gtk-4.0/" -- {} +
fi
rm -rf -- "${HOME:?}/.local/share/macmodubuntu" "${HOME:?}/.local/share/mac-tweaks"      # only our own notes and images
say "Everything is back. Log out and back in to finish."
