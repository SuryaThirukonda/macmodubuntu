import Gio from 'gi://Gio';

const MINUTES = {'Every 10 minutes': 10, 'Every hour': 60, 'Every day': 24 * 60};

export default {
    name: 'Photos',
    description: 'Pictures from a folder, one after another.',
    icon: 'image-x-generic-symbolic',
    sizes: ['small', 'medium', 'large'],
    fill: true,
    options: [
        {key: 'folder', name: 'Folder', type: 'text', value: '~/Pictures'},
        {key: 'change', name: 'Next picture', type: 'choice', choices: Object.keys(MINUTES), value: 'Every hour'},
    ],

    build(kit) {
        const folder = Gio.File.new_for_path(kit.path(kit.options.folder));
        const picture = kit.image(null, kit.fullWidth, kit.fullHeight, {radius: 26});
        const empty = kit.column([kit.icon('image-x-generic-symbolic', 34, {color: 'rgba(255,255,255,0.6)'}),
            kit.label('No pictures here yet', 'note', {align: 'center'})], {spacing: 10});
        empty.set({x: kit.fullWidth / 2 - 60, y: kit.fullHeight / 2 - 32, width: 120, visible: false});
        empty.get_first_child().x_align = 2;
        picture.add_child(empty);
        kit.add(picture);

        let shown = null;
        kit.every(MINUTES[kit.options.change] * 60, () => {
            const names = [];
            try {
                const list = folder.enumerate_children('standard::name,standard::content-type,standard::is-hidden', 0, null);
                for (let info = list.next_file(null); info && names.length < 2000; info = list.next_file(null)) {
                    if (/^image\/(jpeg|png|webp|heic|avif)$/.test(info.get_content_type()) && !info.get_is_hidden())
                        names.push(info.get_name());
                }
            } catch {}
            const others = names.length > 1 ? names.filter(name => name !== shown) : names;
            shown = others[Math.floor(Math.random() * others.length)] ?? null;
            empty.visible = !shown;
            picture.setImage(shown && folder.get_child(shown).get_path());
        });
        kit.click(() => kit.open(shown ? folder.get_child(shown).get_path() : kit.options.folder));
    },
};
