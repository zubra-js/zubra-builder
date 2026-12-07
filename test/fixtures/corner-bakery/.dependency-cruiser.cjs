// The bakery's layer rules. `npm run lint:boundaries` fails when one is broken.
module.exports = {
  forbidden: [
    {
      name: 'rules-stay-pure',
      comment: 'Rules (domain) import only their own rules and shared/domain: no packages, no storage, no screens.',
      severity: 'error',
      from: { path: '^src/[^/]+/domain/' },
      to: { pathNot: ['^src/([^/]+)/domain/', '^src/shared/domain/'] },
    },
    {
      name: 'only-through-doors',
      comment: "Another feature is reached through its index.ts or adapters.ts, never by reaching inside it.",
      severity: 'error',
      from: { path: '^src/([^/]+)/' },
      to: { path: '^src/([^/]+)/(api|application|domain|infrastructure|ui)/', pathNot: ['^src/$1/', '^src/shared/'] },
    },
    {
      name: 'storage-door-for-wiring',
      comment: 'adapters.ts is for wiring only: services.ts, app.ts and bin/ may import it, nothing else.',
      severity: 'error',
      from: { path: '^src/[^/]+/', pathNot: ['^src/services\\.ts$', '^src/app\\.ts$'] },
      to: { path: '^src/[^/]+/adapters\\.ts$' },
    },
    {
      name: 'no-circles',
      comment: 'No feature may depend on itself through others.',
      severity: 'error',
      from: {},
      to: { circular: true },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    tsPreCompilationDeps: true,
  },
};
