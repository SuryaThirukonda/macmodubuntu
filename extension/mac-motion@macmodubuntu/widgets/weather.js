import GWeather from 'gi://GWeather?version=4.0';

// For stations that send no word for the sky: the forecast's picture has one.
const WORDS = [['storm', 'Storm'], ['snow', 'Snow'], ['showers-scattered', 'Light rain'], ['showers', 'Rain'], ['fog', 'Fog'],
    ['overcast', 'Overcast'], ['few-clouds', 'Partly cloudy'], ['cloud', 'Cloudy'], ['wind', 'Windy'], ['clear', 'Clear']];
const word = icon => WORDS.find(([part]) => icon?.includes(part))?.[1] ?? '';

const degrees = value => `${Math.round(value)}°`;

export default {
    name: 'Weather',
    description: 'The weather now and in the next hours, for a city you choose.',
    icon: 'weather-few-clouds-symbolic',
    sizes: ['small', 'medium'],
    options: [{key: 'city', name: 'City', type: 'city', value: null}],

    build(kit) {
        const {city} = kit.options;
        if (!city) {
            kit.add(kit.icon('weather-few-clouds-symbolic', 34, {color: 'yellow'}), kit.space(),
                kit.label('Weather', 'title'), kit.label('Click to choose a city', 'note', {lines: 2}));
            kit.root.get_first_child().x_align = 1;
            kit.click(() => kit.edit());
            return;
        }

        const place = kit.label(city.name, 'title');
        const temperature = kit.label('–', 'number');
        const icon = kit.icon('weather-few-clouds-symbolic', 22);
        const sky = kit.label('', 'body');
        const range = kit.label('', 'note');
        const hours = kit.row([], {spacing: 0});
        if (kit.size === 'small')
            kit.add(place, temperature, kit.space(), kit.row([icon]), sky, range);
        else
            kit.add(kit.row([kit.column([place, temperature]), kit.space(), kit.column([icon, sky, range], {align: 'end'})]), kit.space(), hours);
        [icon, sky, range].forEach(part => (part.x_align = kit.size === 'small' ? 1 : 3));

        // The same weather service, and the same way of asking, as the clock menu of GNOME itself.
        const info = new GWeather.Info({
            application_id: 'org.gnome.Shell',
            contact_info: 'https://gitlab.gnome.org/GNOME/gnome-shell/-/raw/HEAD/gnome-shell.doap',
            enabled_providers: GWeather.Provider.METAR | GWeather.Provider.MET_NO,
            location: GWeather.Location.new_detached(city.name, null, city.latitude, city.longitude),
        });
        const unit = GWeather.TemperatureUnit.DEFAULT;
        const warmth = i => i.get_value_temp(unit);
        kit.connect(info, 'updated', () => {
            const [ok, now] = warmth(info);
            if (!info.is_valid() || !ok)
                return;
            const start = info.get_value_update()[1];
            const coming = info.get_forecast_list().map(i => ({when: i.get_value_update()[1], temp: warmth(i)[1], icon: i.get_symbolic_icon_name()}))
                .filter(({when}) => when > start);
            const day = [now, ...coming.filter(({when}) => when < start + 24 * 3600).map(i => i.temp)];
            const conditions = info.get_conditions();
            temperature.text = degrees(now);
            icon.icon_name = info.get_symbolic_icon_name();
            const [known, value] = info.get_value_sky();
            sky.text = conditions && conditions !== '-' ? conditions
                : known && value !== GWeather.Sky.INVALID ? info.get_sky() : word(icon.icon_name);
            range.text = `H:${degrees(Math.max(...day))}  L:${degrees(Math.min(...day))}`;
            if (kit.size === 'small')
                return;
            hours.destroy_all_children();
            const later = coming.filter(({when}, i) => i === 0 || when - coming[i - 1].when >= 3000).slice(0, 6);
            for (const hour of later) {
                const time = kit.now(city).add_seconds(hour.when - Date.now() / 1000);
                const parts = [kit.label(time.format('%-I %p').replace(' ', ''), 'small', {align: 'center'}), kit.icon(hour.icon, 18),
                    kit.label(degrees(hour.temp), 'body', {align: 'center'})];
                parts[1].x_align = 2;
                hours.add_child(kit.column(parts, {spacing: 4, grow: true}));
            }
        });
        kit.onRemove(() => info.abort());
        kit.every(1800, () => info.update());
        kit.click(() => kit.open('org.gnome.Weather.desktop'));
    },
};
