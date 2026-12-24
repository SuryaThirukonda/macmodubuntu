const HERE = {type: 'city', value: null};

export default {
    name: 'Clock',
    description: 'The time here, or in up to four cities.',
    icon: 'preferences-system-time-symbolic',
    sizes: ['small', 'medium'],
    options: [
        {...HERE, key: 'city1', name: 'City'}, {...HERE, key: 'city2', name: 'Second city', sizes: ['medium']},
        {...HERE, key: 'city3', name: 'Third city', sizes: ['medium']}, {...HERE, key: 'city4', name: 'Fourth city', sizes: ['medium']},
    ],

    build(kit) {
        const {city1, city2, city3, city4} = kit.options;
        if (kit.size === 'small') {
            const face = kit.canvas(kit.width, kit.height, (cr, w, h) => {
                kit.face(cr, w, h, kit.now(city1));
                if (city1) {
                    cr.selectFontFace('SF Pro Display', 0, 1);
                    cr.setFontSize(w / 13);
                    cr.setSourceRGB(0.35, 0.35, 0.38);
                    const {width} = cr.textExtents(city1.name);
                    cr.moveTo((w - width) / 2, h * 0.72);
                    cr.showText(city1.name);
                }
            });
            kit.add(face);
            kit.every(1, face.redraw);
            return;
        }

        const cities = [city1, city2, city3, city4].filter((city, i) => city || i === 0);
        const here = kit.now();
        const faces = [];
        kit.add(kit.space(), kit.row(cities.map(city => {
            const face = kit.canvas(66, 66, (cr, w, h) => kit.face(cr, w, h, kit.now(city), {seconds: false}));
            const hours = Math.round((kit.now(city).get_utc_offset() - here.get_utc_offset()) / 36e8 * 2) / 2;
            const day = Math.sign(kit.now(city).format('%Y%m%d') - here.format('%Y%m%d'));
            faces.push(face);
            return kit.column([
                kit.row([kit.space(), face, kit.space()]),
                kit.label(city?.name ?? 'Here', 'body', {align: 'center', style: 'padding-top: 9px;'}),
                kit.label(`${{'-1': 'Yesterday', 0: 'Today', 1: 'Tomorrow'}[day]}${hours ? `, ${hours > 0 ? '+' : '−'}${Math.abs(hours)}` : ''}`,
                    'small', {align: 'center'}),
            ], {grow: true});
        })), kit.space());
        kit.every(60, () => faces.forEach(face => face.redraw()));
        if (cities.length === 1)
            kit.click(() => kit.edit());
    },
};
