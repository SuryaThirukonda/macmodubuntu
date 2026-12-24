export default {
    name: 'Notes',
    description: 'A few lines you want to keep in sight.',
    icon: 'accessories-text-editor-symbolic',
    sizes: ['small', 'medium', 'large'],
    options: [
        {key: 'title', name: 'Title', type: 'text', value: 'Notes'},
        {key: 'text', name: 'Text', type: 'text', lines: 6, value: ''},
    ],

    build(kit) {
        const {title, text} = kit.options;
        const lines = {small: 5, medium: 5, large: 16}[kit.size];
        kit.add(kit.label(title, 'title', {color: 'yellow', style: 'padding-bottom: 5px;'}),
            kit.label(text || 'Click to write something', text ? 'body' : 'note', {lines}));
        kit.click(() => kit.edit());
    },
};
