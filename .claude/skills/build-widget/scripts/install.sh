#!/bin/bash
# Puts a widget on this person's own desktop. A running desktop picks it up within a second, no log out needed.
#   install.sh my-widget.js            only into the "Edit Widgets" gallery
#   install.sh my-widget.js medium     and also onto the desktop, in that size
set -eu
file=${1:?which widget file?}; size=${2:-}
name=$(basename "$file" .js)
folder=${XDG_DATA_HOME:-$HOME/.local/share}/mac-motion/widgets
schemas=$HOME/.local/share/gnome-shell/extensions/mac-motion@macmodubuntu/schemas
mkdir -p "$folder"
if [ -e "$folder/$name.js" ] && ! cmp -s "$file" "$folder/$name.js"; then
    cp "$folder/$name.js" "$folder/.$name.js.before"        # hidden files are not loaded
    echo "The earlier $name.js is kept as $folder/.$name.js.before"
fi
[ "$(realpath "$file")" = "$(realpath -m "$folder/$name.js")" ] || cp "$file" "$folder/$name.js"
echo "In the gallery: $folder/$name.js"
[ -n "$size" ] || exit 0
sleep 1.5       # the desktop reads the folder first
python3 -I - "$schemas" "$name" "$size" <<'PY'
import json, sys
from gi.repository import Gio
schemas, name, size = sys.argv[1:]
source = Gio.SettingsSchemaSource.new_from_directory(schemas, Gio.SettingsSchemaSource.get_default(), False)
settings = Gio.Settings.new_full(source.lookup('org.gnome.shell.extensions.mac-motion', False), None, None)
text = settings.get_string('desktop-widgets')
# Empty means the three it starts with.
now = json.loads(text) if text else [
    {'kind': 'clock', 'size': 'small', 'side': 'left', 'column': 0, 'row': 0},
    {'kind': 'calendar', 'size': 'small', 'side': 'left', 'column': 2, 'row': 0},
    {'kind': 'weather', 'size': 'medium', 'side': 'left', 'column': 0, 'row': 2}]
if any(card['kind'] == name and card['size'] == size for card in now):
    sys.exit('It is on the desktop already.')
settings.set_string('desktop-widgets', json.dumps(now + [{'kind': name, 'size': size}]))
Gio.Settings.sync()
print(f'On the desktop, {size}.')
PY
