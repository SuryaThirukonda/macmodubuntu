#!/usr/bin/env python3
"""Brings app icons that don't match the MacTahoe set to its shape: a 56/64 rounded square.

Uses the theme's own icon for an app when it has one. Otherwise square icons are trimmed and
resized, and logos of any other shape are placed on a plate, as macOS 26 does.

Usage: app-icons.py HOME PLAN     writes the images, and a PLAN file with one step per line:
    icon   <file to install as>  <image, or a theme icon to point at>
    entry  <app entry to copy>   <new icon name>

The images are SVG files with the picture inside: GNOME draws those at the exact size it needs. It
shrinks large PNG files in one crude step instead, which makes them jagged in the dock.
"""
import base64
import io
import re
import sys
from pathlib import Path

import gi
gi.require_version('GdkPixbuf', '2.0')
from gi.repository import GdkPixbuf
from PIL import Image, ImageStat

SIZE, PLATE = 512, 448
FRAME = """<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="64" height="64">
<defs><clipPath id="c"><rect x="4" y="4" width="56" height="56" rx="13"/></clipPath></defs>
<image x="4" y="4" width="56" height="56" clip-path="url(#c)" xlink:href="data:image/png;base64,%s"/>
</svg>
"""
home, plan = Path(sys.argv[1]), Path(sys.argv[2])
theme = home / '.local/share/icons/MacTahoe/apps/scalable'
out = plan.parent / 'made'
out.mkdir(parents=True, exist_ok=True)
ENTRIES = [home / '.local/share/applications', Path('/usr/share/applications'),
           Path('/var/lib/snapd/desktop/applications'), Path('/var/lib/flatpak/exports/share/applications')]
PICTURES = [home / '.local/share/icons/hicolor', Path('/usr/share/icons/hicolor'),
            Path('/var/lib/flatpak/exports/share/icons/hicolor')]
# App entries whose name differs from the theme's name for the same app.
THEME_NAME = {'code_code': 'visual-studio-code', 'snap-store_snap-store': 'snap-store', 'zoom-client_zoom-client': 'Zoom',
              'dev.zed.Zed': 'zed', 'docker-desktop': 'docker',
              'onlyoffice-desktopeditors_onlyoffice-desktopeditors': 'onlyoffice'}

# Apps whose picture in the theme is out of date.
OWN_LOGO = {'com.anthropic.Claude'}


def picture_for(icon):
    """The best picture file for an Icon= value."""
    if icon.startswith('/'):
        return Path(icon) if Path(icon).exists() else None
    found = []
    for base in PICTURES:
        found += base.glob(f'*/apps/{icon}.svg')
        found += sorted(base.glob(f'*/apps/{icon}.png'), key=lambda f: -int(re.match(r'\d*', f.parts[-3])[0] or 0))
    found += [f for f in (Path(f'/usr/share/pixmaps/{icon}.{e}') for e in ('svg', 'png')) if f.exists()]
    return found[0] if found else None


def load(path):
    buf = GdkPixbuf.Pixbuf.new_from_file_at_scale(str(path), SIZE, SIZE, True)
    buf = buf if buf.get_has_alpha() else buf.add_alpha(False, 0, 0, 0)
    return Image.frombytes('RGBA', (buf.get_width(), buf.get_height()), buf.get_pixels(), 'raw', 'RGBA', buf.get_rowstride())


def solid_part(image):
    mask = image.getchannel('A').point(lambda a: 255 if a > 200 else 0)
    box = mask.getbbox() or (0, 0, *image.size)
    part = mask.crop(box)
    return box, ImageStat.Stat(part).mean[0] / 255, part.width / part.height


def reshape(image):
    """The picture as a full square; FRAME rounds its corners."""
    box, filled, aspect = solid_part(image)
    art = image.crop(box)
    if filled > 0.9 and 0.95 < aspect < 1.05:
        # Already a rounded square: trim its margin; its own edge colour fills any rounder corners.
        art = art.resize((PLATE, PLATE), Image.LANCZOS)
        edge = art.crop((PLATE // 3, 3, 2 * PLATE // 3, 9)).resize((1, 1), Image.BOX).getpixel((0, 0))
        plate = Image.new('RGBA', (PLATE, PLATE), (*edge[:3], 255))
        plate.alpha_composite(art)
    else:
        light = ImageStat.Stat(art.convert('L'), mask=art.getchannel('A')).mean[0] > 190
        top, bottom = ((58, 58, 62), (28, 28, 30)) if light else ((255, 255, 255), (232, 232, 237))
        plate = Image.new('RGBA', (1, PLATE))
        for y in range(PLATE):
            plate.putpixel((0, y), (*(round(a + (b - a) * y / PLATE) for a, b in zip(top, bottom)), 255))
        plate = plate.resize((PLATE, PLATE))
        fit = PLATE * 0.68 / max(art.size)
        art = art.resize((round(art.width * fit), round(art.height * fit)), Image.LANCZOS)
        plate.alpha_composite(art, ((PLATE - art.width) // 2, (PLATE - art.height) // 2))
    return plate.convert('RGB').resize((PLATE // 2, PLATE // 2), Image.LANCZOS)      # enough for a 128px icon at 2x


def write(plate, file):
    data = io.BytesIO()
    plate.save(data, 'PNG', optimize=True)
    file.write_text(FRAME % base64.b64encode(data.getvalue()).decode())


def main():
    steps, seen = [], set()
    for folder in ENTRIES:
        for entry in sorted(folder.glob('*.desktop')) if folder.is_dir() else []:
            if entry.name in seen:
                continue
            seen.add(entry.name)
            text = entry.read_text(errors='replace').split('\n[')[0]
            icon = re.search(r'^Icon=(.+)$', text, re.M)
            if not icon or re.search(r'^(NoDisplay|Hidden)=true', text, re.M):
                continue
            icon, stem = icon[1].strip(), entry.stem
            if any((theme / f'{icon}.{e}').exists() for e in ('svg', 'png')):
                continue                                  # the theme already covers it
            source = picture_for(icon)
            if not source:
                continue
            guesses = [THEME_NAME.get(stem), stem, stem.split('_')[0], stem.lower()]
            if stem in OWN_LOGO:
                guesses = []
            ready = next((g for g in guesses if g and (theme / f'{g}.svg').exists()), None)
            name = icon if not icon.startswith('/') else ready or f'mac-{stem}'
            if ready and name != ready:
                steps.append(f'icon\t{name}.svg\t{ready}.svg')
            elif not ready:
                try:
                    write(reshape(load(source)), out / f'{name}.svg')
                except Exception as error:                # an unreadable picture keeps its old look
                    print(f'skipped {entry.name}: {error}', file=sys.stderr)
                    continue
                steps.append(f'icon\t{name}.svg\t{out / name}.svg')
            if icon.startswith('/'):
                steps.append(f'entry\t{entry}\t{name}')
    plan.write_text('\n'.join(steps) + '\n')


main()
