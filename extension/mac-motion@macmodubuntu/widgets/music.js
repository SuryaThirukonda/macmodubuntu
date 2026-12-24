export default {
    name: 'Music',
    description: 'What is playing, with its controls.',
    icon: 'audio-x-generic-symbolic',
    sizes: ['small', 'medium'],

    build(kit) {
        const wide = kit.size === 'medium';
        const cover = kit.image(null, wide ? kit.height : 58, wide ? kit.height : 58, {radius: wide ? 14 : 10});
        const note = kit.icon('audio-x-generic-symbolic', wide ? 44 : 26, {color: 'rgba(255,255,255,0.6)'});
        note.set({x: wide ? 45 : 16, y: wide ? 45 : 16});
        cover.add_child(note);
        const title = kit.label('Not playing', 'title', {lines: wide ? 2 : 1});
        const artist = kit.label('', 'note');
        const back = kit.button('media-skip-backward-symbolic', () => player?.previous());
        const play = kit.button('media-playback-start-symbolic', () => (player ? player.playPause() : openMusic()), {size: 38, icon: 22});
        const next = kit.button('media-skip-forward-symbolic', () => player?.next());
        const controls = kit.row([back, play, next], {spacing: wide ? 14 : 8});
        const openMusic = () => (player ? player.raise() : kit.open('org.gnome.Rhythmbox3.desktop'));
        if (wide)
            kit.add(kit.row([cover, kit.column([title, artist, kit.space(), controls], {style: `width: ${kit.width - kit.height - 16}px; height: ${kit.height}px;`})], {spacing: 16}));
        else
            kit.add(kit.row([cover, kit.space()]), kit.space(), title, artist, kit.space(), controls);

        let player = null;
        const followed = new Set();
        const tell = () => {
            const {players} = kit.media;
            players.filter(p => !followed.has(p)).forEach(p => {
                followed.add(p);
                kit.connect(p, 'changed', tell);
            });
            player = players.find(p => p.status === 'Playing') ?? players[0] ?? null;
            title.text = player?.trackTitle || 'Not playing';
            artist.text = player?.trackArtists?.join(', ') ?? '';
            cover.setImage(player?.trackCoverUrl);
            note.visible = !player?.trackCoverUrl?.startsWith('file:');
            play.child.icon_name = `media-playback-${player?.status === 'Playing' ? 'pause' : 'start'}-symbolic`;
            [[back, player?.canGoPrevious], [next, player?.canGoNext]].forEach(([button, can]) => (button.reactive = !!can));
            [back, next].forEach(button => (button.opacity = button.reactive ? 255 : 90));
        };
        kit.connect(kit.media, 'player-added', tell);
        kit.connect(kit.media, 'player-removed', tell);
        tell();
        kit.click(openMusic);
    },
};
