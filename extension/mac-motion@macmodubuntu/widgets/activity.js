import Gio from 'gi://Gio';

export default {
    name: 'Activity',
    description: 'How busy the processor, the memory and the disk are.',
    icon: 'power-profile-performance-symbolic',
    sizes: ['small', 'medium'],

    build(kit) {
        const parts = [['Processor', 'pink'], ['Memory', 'green'], ['Disk', 'teal']].map(([name, color]) => ({name, color, value: 0}));
        const [cpu, memory, disk] = parts;
        const side = kit.height;
        const rings = kit.canvas(side, side, (cr, w) => parts.forEach(({value, color}, i) =>
            kit.ring(cr, w / 2, w / 2, w / 2 - 8 - i * 18, 14, value, color)));
        if (kit.size === 'small') {
            kit.add(rings);
        } else {
            parts.forEach(part => (part.label = kit.label('', 'big', {color: part.color})));
            kit.add(kit.row([rings, kit.column(parts.map(part => kit.column([kit.label(part.name, 'note'), part.label])), {spacing: 1})], {spacing: 22}));
        }

        let before = null;
        kit.every(3, async () => {
            const [stat, info] = await Promise.all([kit.read('/proc/stat'), kit.read('/proc/meminfo')]);
            const times = stat.split('\n')[0].trim().split(/\s+/).slice(1, 9).map(Number);
            const total = times.reduce((a, b) => a + b), idle = times[3] + times[4];
            if (before)
                cpu.value = 1 - (idle - before.idle) / Math.max(1, total - before.total);
            before = {total, idle};
            const memoryOf = name => Number(info.match(new RegExp(`^${name}:\\s+(\\d+)`, 'm'))[1]);
            memory.value = 1 - memoryOf('MemAvailable') / memoryOf('MemTotal');
            const room = Gio.File.new_for_path(kit.path('~')).query_filesystem_info('filesystem::size,filesystem::free', null);
            disk.value = 1 - room.get_attribute_uint64('filesystem::free') / room.get_attribute_uint64('filesystem::size');
            parts.forEach(part => part.label && (part.label.text = `${Math.round(part.value * 100)}%`));
            rings.redraw();
        });
        kit.click(() => kit.open('org.gnome.SystemMonitor.desktop'));
    },
};
