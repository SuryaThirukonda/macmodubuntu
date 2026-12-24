import Up from 'gi://UPowerGlib';

const KINDS = {
    [Up.DeviceKind.BATTERY]: ['computer-symbolic', 'This computer'], [Up.DeviceKind.MOUSE]: ['input-mouse-symbolic', 'Mouse'],
    [Up.DeviceKind.KEYBOARD]: ['input-keyboard-symbolic', 'Keyboard'], [Up.DeviceKind.PHONE]: ['phone-symbolic', 'Phone'],
    [Up.DeviceKind.HEADPHONES]: ['audio-headphones-symbolic', 'Headphones'], [Up.DeviceKind.HEADSET]: ['audio-headset-symbolic', 'Headset'],
    [Up.DeviceKind.GAMING_INPUT]: ['input-gaming-symbolic', 'Controller'], [Up.DeviceKind.TABLET]: ['input-tablet-symbolic', 'Tablet'],
};

export default {
    name: 'Batteries',
    description: 'How full the computer and what is connected to it are.',
    icon: 'battery-good-symbolic',
    sizes: ['small', 'medium'],

    build(kit) {
        const client = Up.Client.new();
        const tell = () => {
            const devices = client.get_devices()
                .filter(d => d.is_present !== false && d.kind !== Up.DeviceKind.LINE_POWER && d.kind !== Up.DeviceKind.UPS && d.percentage > 0)
                .sort((a, b) => (b.kind === Up.DeviceKind.BATTERY) - (a.kind === Up.DeviceKind.BATTERY)).slice(0, 4);
            const rings = [0, 1, 2, 3].map(i => ring(kit, devices[i]));
            kit.root.destroy_all_children();
            if (kit.size === 'small')
                kit.add(kit.row([rings[0], kit.space(), rings[1]]), kit.space(), kit.row([rings[2], kit.space(), rings[3]]));
            else
                kit.add(kit.space(), kit.row(rings.map((r, i) => kit.column([
                    kit.row([kit.space(), r, kit.space()]),
                    kit.label(devices[i] ? `${Math.round(devices[i].percentage)}%` : ' ', 'title', {align: 'center', style: 'padding-top: 9px;'}),
                ], {grow: true}))), kit.space());
        };
        kit.connect(client, 'device-added', tell);
        kit.connect(client, 'device-removed', tell);
        kit.every(60, tell);
        kit.click(() => kit.open('gnome-power-panel.desktop'));
    },
};

function ring(kit, device) {
    const charging = [Up.DeviceState.CHARGING, Up.DeviceState.FULLY_CHARGED].includes(device?.state);
    const color = device?.percentage <= 20 && !charging ? 'red' : 'green';
    const canvas = kit.canvas(62, 62, (cr, w) => {
        kit.ring(cr, w / 2, w / 2, w / 2 - 4, 6, (device?.percentage ?? 0) / 100, device ? color : 'gray');
        if (charging) {                     // a small bolt on top of the ring
            cr.setSourceRGB(...kit.colors.white);
            [[1, -1], [-4, 6.5], [-0.5, 6.5], [-1.5, 12], [4, 4], [0.5, 4]]
                .forEach(([x, y], i) => cr[i ? 'lineTo' : 'moveTo'](w / 2 + x, y));
            cr.closePath();
            cr.fill();
        }
    });
    return kit.stack([canvas, device && kit.icon(KINDS[device.kind]?.[0] ?? 'battery-good-symbolic', 22)]);
}
