+++
title = "Building Embedded Extensions"
weight = 1
+++

An extension with an `embedded` target shows a page you host inside the KDP dashboard. The page
reads and changes the user's service objects through the dashboard, using the
[`@kubermatic/embed`](https://www.npmjs.com/package/@kubermatic/embed) library. This guide covers
the security model, what your server must send, how to connect, and how access and consent shape
your page.

For registering the extension, see
[UI Extensions]({{< ref "/developer-platform/v1.3/guides/service-providers/ui-extensions" >}}). For
the signature of every operation, the full list of error codes and the options of the mock host,
see the [`@kubermatic/embed` README on npm](https://www.npmjs.com/package/@kubermatic/embed). For
the fields and limits of the extension objects, see the
[UI Extensions reference]({{< ref "/developer-platform/v1.3/references/ui-extensions" >}}).

## How embedding works

When a user opens an embedded extension, the dashboard loads your URL in an iframe and waits for
your page to connect. Your page then sends requests over `postMessage`, and the dashboard carries
them out:

```text
Your page (iframe, your origin)          KDP dashboard                    KDP API
          |  connect()  ------------------>  |                                  |
          |  <------------  context ------   |                                  |
          |  listObjects('Queue') -------->  |  checks scope, access, consent   |
          |                                  |  -- request with user's token -> |
          |  <------------ objects -------   |  <-------------------------------|
```

The dashboard enforces these rules:

- **Separate origin.** The page must be served from a different origin than the dashboard. The
  dashboard does not show an embedded extension on its own origin, and accepts messages only from
  the origin of the extension's URL.
- **Sandboxed frame.** The iframe has the sandbox tokens `allow-scripts`, `allow-same-origin`,
  `allow-forms`, `allow-modals` and `allow-downloads`. Your page cannot open pop-ups or new tabs and
  cannot navigate the dashboard.
- **No token in the page.** The dashboard sends every request with the signed-in user's own
  credentials. Your page never sees a token, and it can never do more than the user is allowed to
  do.
- **Service scope.** Requests can address only the kinds of objects of the service that registered
  the extension, and only in the workspace the user is viewing. A request for any other kind fails
  with `out-of-scope`.
- **Declared changes.** Reads are always allowed. Creating, patching and deleting need an `access`
  declaration in the extension and the user's consent. See
  [Declaring access and consent](#declaring-access-and-consent).

Above the frame, the dashboard shows a provenance band: a **Third-party extension** badge, the
extension's title, the service that provides it and the origin it is served from. It tells the user
that the content below does not come from the dashboard.

![Provenance band above an embedded extension](extension-provenance-band.png?classes=shadow,border "The provenance band with the Change access button, and the embedded page below it")

Your page runs in a third-party context. Browsers may block or partition its cookies and storage,
so do not rely on a session cookie set outside the frame.

## Serving your page

Your server must allow the dashboard to frame the page. Send a `frame-ancestors` directive with the
dashboard's origin:

```http
Content-Security-Policy: frame-ancestors https://kdp.example.com
```

Do not send `X-Frame-Options: DENY` or `X-Frame-Options: SAMEORIGIN`. If either header is wrong, the
browser leaves the frame blank and `connect()` ends with `timed-out`.

Use `https` for the page. The extension URL must be an absolute `http://` or `https://` URL.

## Quick start

Install the library:

```bash
npm install @kubermatic/embed
```

It is ESM only and has no runtime dependencies. React 19 is an optional peer dependency, needed
only for the React bindings.

Call `connect()` with the dashboard's origins. The page announces itself to the dashboard and
waits for an answer. The result has a `status`:

```ts
import { type KdpClient, connect } from '@kubermatic/embed';

const outcome = await connect({ expectedOrigins: ['https://kdp.example.com'] });

switch (outcome.status) {
  case 'connected':
    await start(outcome.client);
    break;
  case 'not-embedded':
    showMessage('Open this page from the KDP dashboard.');
    break;
  case 'version-mismatch':
    showMessage(`This page does not support dashboard protocol ${outcome.hostProtocolVersion}.`);
    break;
  case 'refused':
    showMessage(`The dashboard refused this page: ${outcome.reason}.`);
    break;
  case 'timed-out':
    showMessage('Could not connect to the dashboard.');
    break;
}

async function start(client: KdpClient) {
  applyTheme(client.context.theme);
  client.on('theme', applyTheme);
  client.on('disconnected', () => showMessage('The dashboard closed the connection.'));

  const queues = await client.listObjects('Queue');
  renderQueues(queues);
}
```

`start`, `showMessage`, `applyTheme` and `renderQueues` stand for your own code.

| Status | Meaning |
| ------ | ------- |
| `connected` | The dashboard accepted the page. `outcome.client` is ready to use. |
| `not-embedded` | The page is not in a frame, for example because it was opened directly. |
| `version-mismatch` | The dashboard speaks an incompatible protocol version. |
| `refused` | The dashboard refused the page for a reason this library version does not know. |
| `timed-out` | Nothing answered in time. Usually a framing header blocks the page, or the dashboard's origin is missing from `expectedOrigins`. |

`expectedOrigins` lists the origins the dashboard may answer from, such as
`https://kdp.example.com`, without a path or trailing slash. `'*'` accepts any origin. Avoid it: any
site that can frame your page could then pose as the dashboard, and your `frame-ancestors` policy
is the only protection.

### React

`@kubermatic/embed/react` connects when `KdpProvider` mounts and closes the connection when it
unmounts. `useKdp()` returns the connection state, the client and the context. `useKdpTheme()`
returns the dashboard's current theme. The data hooks load and change objects through the
provider's client, so you do not need to write effects and state around the client yourself:

```tsx
import { KdpProvider, useKdp, useKdpList, useKdpTheme } from '@kubermatic/embed/react';

export function App() {
  return (
    <KdpProvider options={{ expectedOrigins: ['https://kdp.example.com'] }}>
      <Queues />
    </KdpProvider>
  );
}

function Queues() {
  const { state, client, context } = useKdp();
  const theme = useKdpTheme();
  const queues = useKdpList('Queue');

  if (state === 'connecting') return <p>Connecting…</p>;
  if (!client) return <p>Open this page from the KDP dashboard ({state}).</p>;

  return (
    <main data-theme={theme}>
      {state === 'disconnected' && <p role="alert">The dashboard closed the connection.</p>}
      <h1>{context.service.name}</h1>
      {queues.status === 'loading' && <p>Loading…</p>}
      {queues.error && <p role="alert">{queues.error.message}</p>}
      <ul>
        {queues.data?.map((queue) => (
          <li key={queue.metadata.name}>{queue.metadata.name}</li>
        ))}
      </ul>
    </main>
  );
}
```

`state` is `connecting`, then one of the `connect()` statuses. After the connection ends, a
`connected` state becomes `disconnected`.

Each operation has a hook. The read hooks return `status`, `data`, `error`, `refreshing` and
`refetch`. They send their request when they mount and again when an argument changes, and keep
their data while refreshing, after a failed refetch and after a disconnect:

- `useKdpList(kind)`: lists the objects of a kind, like `listObjects`.
- `useKdpObject(kind, name)`: reads one object, like `getObject`.
- `useKdpRelated(kind, name, identifier)`: reads related objects, like `getRelated`.
- `useKdpFieldOptions(kind, field)`: reads the choices for a field, like `getFieldOptions`.
- `useKdpCan(verb, kind)`: asks whether an operation would be allowed, like `can`.

Every read hook takes `enabled` in its options, `true` by default. While it is `false`, the hook
reports `idle` and sends no request; once it becomes `true`, the hook loads. Use it to wait for an
argument, such as a detail pane that loads only once a queue is selected:

```tsx
import { useKdpObject } from '@kubermatic/embed/react';

function QueueDetails({ selected }: { selected?: string }) {
  const queue = useKdpObject('Queue', selected ?? '', {
    namespace: 'default',
    enabled: selected !== undefined,
  });

  if (queue.status === 'idle') return <p>Select a queue.</p>;
  if (!queue.data) return <p>Loading…</p>;
  return <pre>{JSON.stringify(queue.data, null, 2)}</pre>;
}
```

The write hooks return `mutate`, `mutateAsync`, `status`, `error` and `reset`. `mutate` takes the
arguments of the client operation after the kind. It never rejects: when the write fails, it
resolves with `undefined` and the hook reports the error in `status` and `error`. `mutateAsync`
takes the same arguments and resolves or rejects like the client operation, for use with `await`
in a `try`/`catch` block:

- `useKdpCreate(kind)`: creates an object, like `createObject`.
- `useKdpPatch(kind)`: patches an object, like `patchObject`.
- `useKdpDelete(kind)`: deletes an object, like `deleteObject`.

The read hooks take the namespace in a trailing options object, such as `{ namespace: 'default' }`;
`mutate` takes it as its last argument.

```tsx
import { useKdpDelete } from '@kubermatic/embed/react';

function DeleteQueue({ name }: { name: string }) {
  const remove = useKdpDelete('Queue');

  return (
    <>
      <button
        disabled={remove.status === 'loading'}
        onClick={() => void remove.mutate(name, 'default')}
      >
        Delete {name}
      </button>
      {remove.error && <p role="alert">{remove.error.message}</p>}
    </>
  );
}
```

Once a create, patch or delete settles, mounted read hooks refresh: lists, objects and `can`
answers of the written kind in every namespace, and related objects and field options after a write
of any kind. This also happens when the write failed, because a write that timed out may still have
been applied, but not when the dashboard refused it (`error.isBoundary`). To refresh further kinds,
pass them to the write hook, such as `useKdpCreate('Queue', { invalidates: ['Subscription'] })`.
Only writes through the write hooks or through `useKdp().client` refresh hooks; writes on a client
obtained another way do not.

`useKdpList`, `useKdpObject` and `useKdpRelated` can poll with `refetchIntervalMs`: a number of
milliseconds, `false`, or a function of the current data. Use the function to wait until a
controller has finished, for example after a create:

```tsx
import type { KdpObject } from '@kubermatic/embed';
import { useKdpObject } from '@kubermatic/embed/react';

interface Queue extends KdpObject {
  status?: { conditions?: { type: string; status: string }[] };
}

const isReady = (queue: Queue | undefined) =>
  queue?.status?.conditions?.some((c) => c.type === 'Ready' && c.status === 'True') ?? false;

function QueueStatus({ name }: { name: string }) {
  const queue = useKdpObject<Queue>('Queue', name, {
    namespace: 'default',
    refetchIntervalMs: (data) => (isReady(data) ? false : 2000),
  });

  if (!queue.data) return <p>Loading…</p>;
  return <p>{isReady(queue.data) ? 'Ready' : 'Provisioning…'}</p>;
}
```

Each poll is a request the dashboard sends to the KDP API with the user's credentials, so intervals
below 1000 ms are raised to 1000 ms. A poll starts only after the previous request has finished.
Polling pauses while the page is hidden and stops once the connection ends.

For the arguments, options and result fields of every hook, see the
[`@kubermatic/embed` README](https://www.npmjs.com/package/@kubermatic/embed).

## Context

`client.context` is available as soon as the page is connected, without a request:

| Field | Value |
| ----- | ----- |
| `workspace` | The path of the user's current workspace without the `root:` prefix, such as `acme:team`. Every request runs in this workspace. |
| `service` | The `id` and `name` of the service that registered the extension. `name` is the title the catalogue shows, such as `Example Queues`. |
| `kinds` | The service's kinds as `group` and `kind` pairs. These are the kinds the client can address. |
| `object` | For a `ServiceObjectContextMenu`, the object the user opened the extension on: `group`, `kind`, `name` and `namespace`. Not set for a page button. |
| `user` | The `name` of the signed-in user. |
| `theme` | `light` or `dark`. Updated when the user switches the dashboard's theme; listen to the `theme` event to follow it. |

These are the same values as the [URL placeholders]({{< ref "/developer-platform/v1.3/guides/service-providers/ui-extensions#url-placeholders" >}}),
so the page does not need placeholders in its URL to connect.

## Operations

Each operation takes a kind name from `context.kinds`, such as `Queue`, and returns a promise:

- `listObjects`: lists the objects of a kind, in one namespace or in all namespaces the user can
  read.
- `getObject`: reads one object.
- `createObject`: creates an object.
- `patchObject`: changes an object with a JSON merge patch
  ([RFC 7386](https://www.rfc-editor.org/rfc/rfc7386)): objects merge, `null` removes a field,
  anything else replaces it.
- `deleteObject`: deletes an object.
- `getRelated`: reads the objects related to an object, such as its connection Secret. See
  [Related objects](#related-objects).
- `getFieldOptions`: reads the choices the dashboard's forms offer for a field. See
  [Field options](#field-options).
- `can`: asks whether an operation would be allowed, to decide whether to show a control.

For the signatures, namespace rules and events, see the
[`@kubermatic/embed` README](https://www.npmjs.com/package/@kubermatic/embed).

## Declaring access and consent

The extension's `spec.target.embedded.access` lists the changes the page may ask for. Each entry is
a list of `resources` (`group` and `kind`) and a list of `verbs`. The only verbs are `create`,
`patch` and `delete`. Reading the service's kinds is always allowed and is not declared:

```yaml
target:
  embedded:
    url: "https://console.provider.example/queues"
    access:
      - resources:
          - group: queues.provider.example
            kind: Queue
        verbs: ["create", "patch", "delete"]
```

A change that is not declared fails with `not-declared` without reaching the platform. Omit
`access` for a read-only extension.

When an extension declares access, the dashboard shows a consent dialog the first time a user
opens it. The dialog names the service and the origin and lists each declared kind and verb. The
user can choose **Keep read-only**, **Allow selected** or **Allow all**, and can allow only some
kinds and verbs. Closing the dialog counts as **Keep read-only**. The frame loads only after the
user has decided. An extension without `access` shows no dialog.

![Consent dialog](extension-consent-dialog.png?classes=shadow,border "Consent dialog for an extension that declares patch and delete on Queue, with patch selected")

- The decision is stored in the browser's `localStorage`, per user, service and extension. It is not
  stored on the server, so a user is asked again in another browser.
- If the extension's origin or its declared `access` changes, the user is asked again, with the
  earlier choices already selected.
- **Change access** in the provenance band opens the dialog again. When the user changes the
  grants, the dashboard reloads the frame, and the page connects again under the new grants.
- A change the user has not allowed fails with `not-consented`. Consent never grants more than the
  user's own permissions.

Expect a user to keep your page read-only, and build the page to work that way. Use `can()` to
hide or disable controls the user cannot use:

```ts
const canDelete = await client.can('delete', 'Queue', 'default');
deleteButton.disabled = !canDelete;
```

`can()` answers `true` only when the dashboard would let the request through (for a change:
declared and allowed) and the user's permissions allow it. It asks the dashboard every time and is
not cached. A `true` is not a guarantee: the request can still fail, for example if permissions
change in between.

## Related objects

`getRelated(kind, name, identifier, namespace)` returns the objects linked to a service object
through a related resource of your `PublishedResource`, such as a Secret with connection details.
Two things must be in place:

- The api-syncagent writes a `related-resources.syncagent.kcp.io/<identifier>.<n>` annotation on the
  source object for each related object, where `<identifier>` is the `identifier` of the related
  resource and `<n>` counts from `0`. It does this only for related resources with
  `origin: service`:

  ```yaml
  annotations:
    related-resources.syncagent.kcp.io/credentials.0: '{"namespace":"default","name":"orders-credentials","apiVersion":"v1","kind":"Secret"}'
  ```

- Each related object carries the label `services.kdp.k8c.io/owned-by` with the source object's
  resource as `<plural>.<group>`. KDP does not set this label; your service must add it, because
  anyone who can change the source object can also change its annotations:

  ```yaml
  labels:
    services.kdp.k8c.io/owned-by: queues.queues.provider.example
  ```

The dashboard leaves out related objects without that label, with a label naming another resource,
or that no longer exist. The result can be empty.

```ts
const [credentials] = await client.getRelated('Queue', 'orders', 'credentials', 'default');
```

## Field options

`getFieldOptions(kind, field, namespace)` returns the choices the dashboard's own form offers for a
field, as `value` and `label` pairs. The choices come from the `kdp:options` block on that field in
your CRD; see
[Offering choices in forms]({{< ref "/developer-platform/v1.3/guides/service-providers/configuring-services#offering-choices-in-forms" >}}).

```ts
const plans = await client.getFieldOptions('Queue', 'spec.plan', 'default');
```

A field path is a list of property names separated by dots. Add `[]` after a property that holds a
list to step into its items, such as `spec.consumers[].name`.

- It is a read, so it needs no `access` declaration and no consent.
- A `local` source must list one of the service's kinds; otherwise the call fails with
  `out-of-scope`. A `vwcatalog` source reads the service catalogue and has no such limit.
- A field without a `kdp:options` block fails with `not-found`.

## Errors

Every operation rejects with a `KdpEmbedError`. It has a `code`, a readable `message` and a `kind`
derived from the code:

| Kind | Meaning |
| ---- | ------- |
| `boundary` | The dashboard refused the request before it reached the platform: the kind is not one of the service's (`out-of-scope`), the extension did not declare the change (`not-declared`), or the user did not allow it (`not-consented`). |
| `platform` | The platform rejected the request made with the user's credentials, or failed to handle it, for example `forbidden`, `not-found` or `conflict`. |
| `transport` | The channel failed: no answer in time, the connection closed, a malformed message, or a parameter the dashboard rejects by its shape. |
| `unknown` | A code this library version does not know, for example one added by a newer dashboard. `message` is still set. |

Use `isKdpEmbedError()` to tell these errors from others. `error.isBoundary` is a shorthand for
`error.kind === 'boundary'`, and `errorKind(code)` maps a code to its kind:

```ts
import { isKdpEmbedError } from '@kubermatic/embed';

try {
  await client.deleteObject('Queue', 'orders', 'default');
} catch (error) {
  if (!isKdpEmbedError(error)) throw error;
  if (error.isBoundary) showMessage('This extension may not delete queues.');
  else if (error.code === 'forbidden') showMessage('You may not delete this queue.');
  else showMessage(error.message);
}
```

The full list of codes is in the [`@kubermatic/embed` README](https://www.npmjs.com/package/@kubermatic/embed).

## Local development

`createMockHost()` from `@kubermatic/embed/testing` starts an in-memory dashboard and returns a
client connected to it. It checks scope, namespaces and payloads as the dashboard does, but applies
no access or consent rules unless you set `can` or `fail`. Use it in unit tests, or to run the page
outside the dashboard:

```ts
import { connect } from '@kubermatic/embed';
import { createMockHost } from '@kubermatic/embed/testing';

const outcome = await connect({ expectedOrigins: ['https://kdp.example.com'] });

if (outcome.status === 'connected') {
  await start(outcome.client);
} else if (outcome.status === 'not-embedded' && location.hostname === 'localhost') {
  const host = createMockHost({
    context: { kinds: [{ group: 'queues.provider.example', kind: 'Queue' }] },
    objects: {
      Queue: [{ metadata: { name: 'orders', namespace: 'default' }, spec: { plan: 'small' } }],
    },
    can: ({ verb }) => verb !== 'delete',
  });
  await start(host.client);
}
```

With React, pass the mock client to `KdpProvider`. The provider then skips the handshake, reports
`connected` and leaves closing the client to you. The hooks load through the mock client:

```tsx
import { render, screen } from '@testing-library/react';

import { KdpProvider } from '@kubermatic/embed/react';
import { createMockHost } from '@kubermatic/embed/testing';

it('lists the queues', async () => {
  const host = createMockHost({
    context: { service: { id: 'queues', name: 'Example Queues' } },
    objects: { Queue: [{ metadata: { name: 'orders', namespace: 'default' } }] },
  });

  render(
    <KdpProvider client={host.client}>
      <Queues />
    </KdpProvider>,
  );

  expect(await screen.findByText('orders')).toBeInTheDocument();
  host.close();
});
```

Hooks refresh after every write, so a test that counts client calls also sees these refreshes as
further `listObjects`, `getObject` and similar calls.

The mock host can also seed related objects and field options, switch the theme and simulate a
disconnect. See the [`@kubermatic/embed` README](https://www.npmjs.com/package/@kubermatic/embed)
for its options.

## Related topics

- [UI Extensions]({{< ref "/developer-platform/v1.3/guides/service-providers/ui-extensions" >}})
- [UI Extensions reference]({{< ref "/developer-platform/v1.3/references/ui-extensions" >}})
- [Configuring Services]({{< ref "/developer-platform/v1.3/guides/service-providers/configuring-services" >}})
- [Publishing Resources]({{< ref "/developer-platform/v1.3/guides/service-providers/publish-resources" >}})
- [Dashboard Configuration]({{< ref "/developer-platform/v1.3/guides/platform-administration/dashboard-configuration" >}})
- [`@kubermatic/embed` on npm](https://www.npmjs.com/package/@kubermatic/embed)
