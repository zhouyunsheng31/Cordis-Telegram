# External plugin examples (P2b / P4a MVP)

Each folder is a local plugin package in the P4a local format:

```text
examples/external-plugins/<slug>/
  manifest.json     # declarative manifest (schemaVersion 1, runtime: "quickjs")
  dist/main.js      # entry source evaluated inside QuickJS with the `tweb` SDK
```

- `word-count/`: selected text → composer toolbar action → declarative word-count card.
  Permissions: `commands.register`, `ui.render:message`, `ui.slot:toolbar`,
  `message.read:selected`, `settings.read`.
- `message-card/`: host-matched `/todo ...` message → declarative card; its button
  dispatches an `action` event only (never sends a chat message). Permissions:
  `ui.render:message`, `message.read:matched`, `storage.private`, `settings.read`,
  `events.subscribe:external`.

## Loading

There is no market/URL install in P4a: packages are plain local data. Load them
from the debug API (or call `host.getExternalRuntime().installPackage(pkg, {grantedPermissions})`):

```js
// Browser console / debug API (after the kernel booted)
const wcManifest = await fetch('/examples/external-plugins/word-count/manifest.json').then((r) => r.json());
const wcSource = await fetch('/examples/external-plugins/word-count/dist/main.js').then((r) => r.text());
await __twebPlugins.external.install(
  {manifest: wcManifest, source: wcSource},
  {permissions: wcManifest.permissions} // explicit grant; default is deny-all
);

// Word count: toolbar button appears in the composer; click it with text selected.
// Or invoke the command directly:
await __twebPlugins.external.runCommand('org.example.word-count', 'wordCount', {selectionText: 'hello world'});

// Message card: render a message whose text starts with "/todo "
const mcManifest = await fetch('/examples/external-plugins/message-card/manifest.json').then((r) => r.json());
const mcSource = await fetch('/examples/external-plugins/message-card/dist/main.js').then((r) => r.text());
await __twebPlugins.external.install(
  {manifest: mcManifest, source: mcSource},
  {permissions: mcManifest.permissions}
);
```

In app code / tests, the same install helper accepts the package object:

```ts
const host = new TwebPluginHost({...});
// ... register built-ins ...
await host.boot();
const runtime = host.getExternalRuntime();
await runtime.installPackage({manifest, source}, {grantedPermissions: manifest.permissions});
```

Boot-time loading is also possible via the host option
`new TwebPluginHost({externalPlugins: [{package, grantedPermissions}]})`; the
plugins still follow the same plan/config lifecycle (`?plugins=-org.example.word-count`
can disable an installed plugin; URL parameters never grant permissions).


## SDK v1 / P5.5 status

- SDK v1 API/error/manifest contract is documented in `docs/plugin-p5-external-sdk.md` (alongside the new slot permission audit: P5.1–P5.5 slots are not opened to external packages; `requiredPermissionForUISlot` returns `null`).
- Both examples (`word-count`, `message-card`) remain verified by `src/tests/pluginExternalSdk.test.ts`, `src/tests/pluginExternalRuntime.test.tsx`, `src/tests/pluginP5eSecurity.test.ts` and the real-browser `scripts/plugin-e2e.mjs`.
