#!/bin/bash
# Runs a widget in a throwaway GNOME session that nobody sees, checks it and takes pictures of it: every size,
# on a bright and on a dark wallpaper, once as glass and once as in Power Saver. The desktop you are logged
# into is not touched. Takes about 15 seconds.
#   preview.sh my-widget.js [--options '{"key": "value"}'] [--wait 6] [--with ~/some/file]... [--click] [--out folder]
# --options  values for the widget's options, as the person would set them
# --wait     seconds before the picture (4); more for a slow web page
# --click    also clicks every widget once and takes a picture of what came of it
# --with     a file or folder from your home that the widget reads; the session's home is empty otherwise
set -eu
here=$(cd "$(dirname "$(readlink -f "$0")")" && pwd)
repo=$(cd "$here/../../../.." && pwd)
motion=mac-motion@macmodubuntu
usage() { sed -n '5,9p' "$0" | cut -c3-; exit 2; }
file= options='{}' wait=4 out= click= with=()
while [ $# -gt 0 ]; do
    case $1 in
        --options) options=$2; shift ;; --wait) wait=$2; shift ;; --out) out=$2; shift ;; --with) with+=("$2"); shift ;; --click) click=1 ;;
        -*) usage ;; *) file=$1 ;;
    esac
    shift
done
[ -f "$file" ] || usage
command -v gnome-shell > /dev/null || { echo "This needs GNOME Shell on this computer."; exit 1; }
name=$(basename "$file" .js)
out=${out:-$(mktemp -d "${TMPDIR:-/tmp}/widget-$name-XXXX")}
mkdir -p "$out"; out=$(cd "$out" && pwd)
work=$(mktemp -d "${TMPDIR:-/tmp}/widget-preview-XXXX")
trap 'rm -rf -- "$work"' EXIT
home=$work/home
ext=$home/.local/share/gnome-shell/extensions
mkdir -p "$ext" "$home/.local/share/icons" "$home/.local/share/mac-motion/widgets" "$work/run"
chmod 700 "$work/run"
cp -r "$repo/extension/$motion" "$ext/"
glib-compile-schemas "$ext/$motion/schemas"
cp -r "$here/harness" "$ext/widget-preview@macmodubuntu"
cp "$file" "$home/.local/share/mac-motion/widgets/$name.js"
for part in .themes .local/share/fonts .local/share/icons/MacTahoe .local/share/icons/MacTahoe-dark \
    .local/share/gnome-shell/extensions/blur-my-shell@aunetx .local/share/gnome-shell/extensions/user-theme@gnome-shell-extensions.gcampax.github.com; do
    if [ -e "$HOME/$part" ]; then ln -s "$HOME/$part" "$home/$part"; fi
done
for path in "${with[@]}"; do
    path=$(realpath -s "$path")
    case $path in "$HOME"/*) mkdir -p "$(dirname "$home${path#"$HOME"}")"; ln -s "$path" "$home${path#"$HOME"}" ;; esac
done

# Each size twice: on the bright left half and on the dark right half.
python3 -I - "$name" "$options" "$file" > "$work/settings" <<'PY'
import json, re, sys
name, options, file = sys.argv[1:]
source = open(file).read()
found = re.search(r'sizes:\s*\[([^\]]*)\]', source)
sizes = re.findall(r'small|medium|large', found[1]) if found else ['small', 'medium', 'large']
at = {'small': ((0, 0), (4, 0)), 'medium': ((2, 0), (0, 0)), 'large': ((0, 2), (0, 2))}
cards = [{'kind': name, 'size': size, 'side': side, 'column': spot[0], 'row': spot[1], 'options': json.loads(options)}
         for size in ('small', 'medium', 'large') if size in sizes for side, spot in zip(('left', 'right'), at[size])]
text = json.dumps(cards).replace('\\', '\\\\').replace("'", "\\'")
print(f"[org/gnome/shell/extensions/mac-motion]\ndesktop-widgets='{text}'\n")
PY
cat >> "$work/settings" <<EOS
[org/gnome/shell]
enabled-extensions=['blur-my-shell@aunetx', 'user-theme@gnome-shell-extensions.gcampax.github.com', '$motion', 'widget-preview@macmodubuntu']
disabled-extensions=['ding@rastersoft.com', 'ubuntu-dock@ubuntu.com', 'ubuntu-appindicators@ubuntu.com', 'tiling-assistant@ubuntu.com', 'snapd-prompting@canonical.com', 'snapd-search-provider@canonical.com', 'web-search-provider@ubuntu.com']
welcome-dialog-last-shown-version='99'
[org/gnome/shell/extensions/user-theme]
name='MacTahoe-Dark'
[org/gnome/desktop/interface]
icon-theme='MacTahoe-dark'
font-name='$(gsettings get org.gnome.desktop.interface font-name | tr -d "'")'
color-scheme='prefer-dark'
[org/gnome/system/wsdd]
display-mode='disabled'
[org/gnome/desktop/background]
picture-options='none'
color-shading-type='horizontal'
primary-color='#ffffff'
secondary-color='#101018'
EOS
dconf dump /org/gnome/shell/extensions/blur-my-shell/ | sed -E 's|^\[/\]$|[org/gnome/shell/extensions/blur-my-shell]|; t; s|^\[(.*)\]$|[org/gnome/shell/extensions/blur-my-shell/\1]|' >> "$work/settings"

# A widget with an endless loop must not use up the computer's memory.
limit=()
if systemd-run --user --scope -q -p MemoryMax=2500M true 2> /dev/null; then
    limit=(systemd-run --user --scope -q -p MemoryMax=2500M -p MemorySwapMax=0)
fi
status=0
"${limit[@]}" env -i HOME="$home" USER="$USER" LOGNAME="$USER" LANG="${LANG:-C.UTF-8}" PATH=/usr/bin:/bin SHELL=/bin/bash \
    XDG_RUNTIME_DIR="$work/run" XDG_DATA_DIRS=/usr/share/ubuntu:/usr/local/share:/usr/share \
    XDG_CURRENT_DESKTOP=ubuntu:GNOME XDG_SESSION_TYPE=wayland GNOME_SHELL_SESSION_MODE=ubuntu \
    NAME="$name" OUT="$out" WAIT="$wait" CLICK="$click" \
    timeout $((55 + ${wait%.*})) dbus-run-session -- bash -c "dconf load / < '$work/settings'; exec gnome-shell --headless --wayland --no-x11 --wayland-display=wl-widget --virtual-monitor 1200x720 --mode=ubuntu --force-animations" \
    > "$work/log" 2>&1 || status=$?

sed -n 's/.*PREVIEW //p' "$work/log"
# Mistakes in the widget itself, without the noise of the session around it.
grep -aE "Mac Motion widget|widgets/$name\.js|JS ERROR|already been? disposed|already disposed" -A3 "$work/log" | grep -avE "PREVIEW|^--|DING" \
    | sed "s|file://$home/.local/share/gnome-shell/extensions/$motion/||g; s|file://$home/.local/share/mac-motion/||g" | awk '!seen[$0]++' | head -20 || true
# Things that work in a preview but go wrong later.
grep -nE "GLib\.(timeout_add|idle_add)|setInterval|setTimeout" "$file" | sed 's/^/PROBLEM keeps running after the widget is removed, use kit.every(): line /' || true
grep -nE "(^|[^t])\.connect\(" "$file" | grep -v "kit\.connect" | sed 's/^/PROBLEM is never disconnected, use kit.connect(): line /' || true
if ! grep -q "PREVIEW done" "$work/log"; then
    cp "$work/log" "$out/$name.log"
    echo "PROBLEM the hidden session ended early ($status), which is not always the widget's fault: with many programs or"
    echo "previews running at once it can run out of room. Try once more by itself. The whole log: $out/$name.log"
    tail -3 "$work/log"; exit 1
fi
