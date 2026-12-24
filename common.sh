# Shared by install.sh and uninstall.sh. Not meant to be run by itself.
state=$HOME/.local/share/macmodubuntu           # what was there before, so uninstall.sh can put it back
extensions=$HOME/.local/share/gnome-shell/extensions
icons=$HOME/.local/share/icons
motion=mac-motion@macmodubuntu
glass=/org/gnome/shell/extensions/blur-my-shell
dock=/org/gnome/shell/extensions/dash-to-dock

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
stop() { printf '%s\n' "$*" >&2; exit 1; }

# Adds (or takes out) one name in a settings list: list_edit add|remove SCHEMA KEY NAME
list_edit() {
    python3 -I - "$@" <<'PY'
import ast, subprocess, sys
how, schema, key, name = sys.argv[1:]
now = subprocess.run(['gsettings', 'get', schema, key], capture_output=True, text=True, check=True).stdout
names = ast.literal_eval(now.strip().removeprefix('@as '))
new = [n for n in names if n != name] + ([name] if how == 'add' and name not in names else [])
if how == 'add' and name in names:
    new = names
if new != names:
    subprocess.run(['gsettings', 'set', schema, key, str(new)], check=True)
PY
}
