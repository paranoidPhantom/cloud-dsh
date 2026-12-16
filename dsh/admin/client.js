window.__ModuleLoader__.load({
  id: 'cloud-dsh-admin',
  factory(require) {
    const { createElement: h, useState, useSyncExternalStore } = require('react');
    const { resolveSlotLabel } = require('@deepseek-ai/dsh-client-ui-slots/client');

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        const subscribe = listener => {
          const offSections = ctx.slots.subscribe('settings.section', listener);
          const offLocale = ctx.locale.subscribe(listener);
          return () => { offSections(); offLocale(); };
        };
        const snapshot = () => `${ctx.slots.getVersion('settings.section')}:${ctx.locale.getSnapshot().revision}`;

        function AdminSettings({ renderFactorySlot }) {
          useSyncExternalStore(subscribe, snapshot);
          const [section, setSection] = useState('models');
          const sections = ctx.slots.entries('settings.section').map(({ options }) => options)
            .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
          const active = sections.find(item => item.id === section);

          return h('main', { style: {
            position: 'fixed', inset: 0, overflow: 'auto', padding: 'clamp(16px, 4vw, 48px)',
            background: 'var(--dsw-alias-bg-l1, Canvas)', color: 'var(--dsw-alias-text-primary, CanvasText)',
          } },
          h('h1', null, 'Global settings'),
          h('nav', { 'aria-label': 'Settings sections', style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginBlock: '16px 24px' } },
            sections.map(item => h('button', {
              type: 'button', key: item.id, 'aria-current': item === active ? 'page' : undefined,
              onClick: () => setSection(item.id),
            }, resolveSlotLabel(item.label) ?? item.id))),
          active && renderFactorySlot('settings.section.view', { id: active.id, close() {} }));
        }

        return ctx.slots.register({ name: 'root', priority: -1 }, AdminSettings);
      },
    };
  },
});
