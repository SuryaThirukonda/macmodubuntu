export default {
    name: 'My widget',
    description: 'One sentence: what a glance at it tells.',
    icon: 'starred-symbolic',
    sizes: ['small', 'medium'],
    options: [
        {key: 'title', name: 'Title', type: 'text', value: 'Hello'},
    ],

    build(kit) {
        const {title} = kit.options;

        // 1. the parts
        const value = kit.label('–', 'number');
        const note = kit.label('', 'note');
        kit.add(kit.label(title, 'title', {color: 'teal'}), kit.space(), value, note);
        if (kit.size === 'medium') {
            // something more, not the same thing wider
        }

        // 2. what goes into them, now and then again every so many seconds
        kit.every(60, async () => {
            const text = await kit.read('/proc/uptime');
            if (text === null)
                return;                 // keep the last good value
            value.text = `${Math.floor(parseFloat(text) / 3600)}`;
            note.text = 'hours since start';
        });

        // 3. what a click does
        kit.click(() => kit.edit());
    },
};
