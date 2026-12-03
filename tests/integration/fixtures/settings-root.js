// Test-only root chrome around the real DSH Plugins settings section.
// Host state and client services remain the real runtime implementations.
window.__ModuleLoader__.load({
  id: 'dsh-integration-settings',
  factory(require) {
    const React = require('react');
    return {
      inject: ['slots'],
      apply(ctx) {
        // No Session exists in this settings-only profile. The official renderer
        // still wraps root in session-maybe, so provide explicit absence only.
        const absent = { key: undefined, hooks: {}, keyedHooks: {}, props: {} };
        const source = { getSnapshot: () => absent, subscribe: () => () => {} };
        ctx.slots.installScope('session', { current: source, bindingSource: () => source, renderArea: (_binding, props) => props.children });
        ctx.slots.register({
          name: 'root',
          children: { 'settings.section': { kind: 'list', scope: 'root' } },
        }, function IntegrationSettingsRoot({ renderSlot }) {
          return React.createElement('main', { style: { maxWidth: 860, margin: '0 auto', padding: 24 } },
            React.createElement('p', { style: { position: 'fixed', top: 4, right: 16, zIndex: 10000, margin: 0, padding: '5px 9px', border: '1px solid #cdd5e4', borderRadius: 5, background: '#ffffffee', fontSize: 12, color: '#536178' } }, 'Isolated DSH test profile · real settings modules and Host RPC'),
            renderSlot('settings.section', {}, { only: 'plugins' }));
        });
      },
    };
  },
});
