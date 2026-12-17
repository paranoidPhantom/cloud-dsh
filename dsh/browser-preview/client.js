window.__ModuleLoader__.load({
  id: 'cloud-dsh-browser-preview',
  factory(require) {
    const { createElement, useEffect, useState } = require('react');
    const id = 'cloud-dsh-browser-preview';

    function BrowserPreview({ useTabInfo }) {
      const { tab } = useTabInfo();
      const [frame, setFrame] = useState();
      useEffect(() => {
        setFrame(undefined);
        if (!tab.visible) return;
        let url;
        let timer;
        let pending;

        function show(blob) {
          if (url) URL.revokeObjectURL(url);
          url = blob ? URL.createObjectURL(blob) : undefined;
          setFrame(url);
        }

        async function poll() {
          const request = new AbortController();
          pending = request;
          const started = performance.now();
          try {
            const response = await fetch('/_cloud-dsh/browser-frame', { signal: request.signal, cache: 'no-store' });
            const blob = response.ok && response.headers.get('content-type') === 'image/jpeg'
              ? await response.blob() : undefined;
            if (!request.signal.aborted) show(blob);
          } catch {
            if (!request.signal.aborted) show();
          } finally {
            if (!request.signal.aborted) timer = setTimeout(poll, Math.max(0, 1000 - (performance.now() - started)));
          }
        }

        function stop() {
          clearTimeout(timer);
          pending?.abort();
          if (url) URL.revokeObjectURL(url);
          url = undefined;
        }

        function visibilityChanged() {
          stop();
          setFrame(undefined);
          if (!document.hidden) void poll();
        }

        visibilityChanged();
        document.addEventListener('visibilitychange', visibilityChanged);
        return () => {
          document.removeEventListener('visibilitychange', visibilityChanged);
          stop();
        };
      }, [tab.visible]);

      if (!tab.visible) return null;
      if (!frame) return createElement('p', { style: { padding: '1rem' } }, 'Waiting for a browser tool to use an open tab.');
      return createElement('img', { src: frame, alt: 'Agent browser preview', style: { display: 'block', width: '100%', height: 'auto' } });
    }

    return {
      inject: ['sidebarRightTabs', 'slots'],
      apply(ctx) {
        const title = () => 'Browser Preview';
        ctx.effect(() => ctx.sidebarRightTabs.register({
          id, kind: 'cloud-dsh-browser-preview', title,
          guide: [{ id: 'preview', order: 31, title, description: () => 'Watch the tab used by the latest browser tool.' }],
        }));
        ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
          name: 'sidebar.right.pane.tab', key: id,
        }, BrowserPreview)));
      },
    };
  },
});
