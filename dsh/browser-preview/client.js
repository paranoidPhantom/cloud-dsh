window.__ModuleLoader__.load({
  id: 'cloud-dsh-browser-preview',
  factory(require) {
    const { createElement, useEffect, useState } = require('react');
    const { IconGlobeOutlineRegular } = require('@deepseek-ai/dsh-client-ui-primitives/client');
    const id = 'cloud-dsh-browser-preview';

    function BrowserPreview({ useTabInfo, sessionId }) {
      const { tab } = useTabInfo();
      const [hidden, setHidden] = useState(document.hidden);
      useEffect(() => {
        const update = () => setHidden(document.hidden);
        document.addEventListener('visibilitychange', update);
        return () => document.removeEventListener('visibilitychange', update);
      }, []);

      if (!tab.visible || hidden || !sessionId) return null;
      return createElement('iframe', {
        key: sessionId, title: 'Interactive chat browser', src: `/_cloud-dsh/browser/?chat=${encodeURIComponent(sessionId)}`,
        allow: 'clipboard-read; clipboard-write; fullscreen', allowFullScreen: true,
        style: { display: 'block', width: '100%', height: '100%', border: 0 },
      });
    }

    return {
      inject: ['sidebarRightTabs', 'slots'],
      apply(ctx) {
        const title = () => 'Browser Preview';
        ctx.effect(() => ctx.sidebarRightTabs.register({
          id, kind: 'cloud-dsh-browser-preview', title,
          guide: [{ id: 'preview', order: 31, title, icon: IconGlobeOutlineRegular, description: () => 'Interact with the same Chrome browser as your agent.' }],
        }));
        ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
          name: 'sidebar.right.pane.tab', key: id,
        }, BrowserPreview)));
      },
    };
  },
});
