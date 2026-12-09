+++
title = "UI Extensions"
weight = 3
+++

Fields, limits and runtime rules of the `ui.kdp.k8c.io/v1alpha1` UI extension objects and of
`spec.ui.extensions` on a `Service`. For how to use them, see
[UI Extensions]({{< ref "/developer-platform/v1.3/guides/service-providers/ui-extensions" >}}) and
[Building Embedded Extensions]({{< ref "/developer-platform/v1.3/guides/service-providers/ui-extensions/building-embedded-extensions" >}}).

Limits marked as admission are checked by the API server when an object is created or updated.
Rules marked as dashboard are applied by the dashboard when it shows an entry; an object that
breaks them is accepted, but its entry is not shown.

## ServiceInstancePageButton

A button in the header of a service's object list. API version `ui.kdp.k8c.io/v1alpha1`,
cluster-scoped.

| Field | Type | Required | Limits |
| ----- | ---- | -------- | ------ |
| `spec.title` | string | Yes | 1 to 64 characters. Label of the button. |
| `spec.description` | string | No | Up to 256 characters. Shown as a tooltip. |
| `spec.target` | [`ExtensionTarget`](#extensiontarget) | Yes | Exactly one of `external` or `embedded`. |

## ServiceObjectContextMenu

An entry in the **...** menu of a single service object. API version `ui.kdp.k8c.io/v1alpha1`,
cluster-scoped.

| Field | Type | Required | Limits |
| ----- | ---- | -------- | ------ |
| `spec.title` | string | Yes | 1 to 64 characters. Label of the entry. |
| `spec.description` | string | No | Up to 256 characters. Shown as a tooltip. |
| `spec.resources` | list of [`GroupKind`](#groupkind) | No | Up to 32 items. The kinds of objects that show the entry. Empty or missing: every kind the service offers. |
| `spec.target` | [`ExtensionTarget`](#extensiontarget) | Yes | Exactly one of `external` or `embedded`. |

## GroupKind

| Field | Type | Required | Limits |
| ----- | ---- | -------- | ------ |
| `group` | string | No | API group. Empty or missing means the core API group. |
| `kind` | string | Yes | 1 to 253 characters. |

## ExtensionTarget

Set exactly one of `external` and `embedded` (admission: at least one and at most one property).

| Field | Type | Description |
| ----- | ---- | ----------- |
| `external` | [`ExternalTarget`](#externaltarget) | Open the URL in a new browser tab. |
| `embedded` | [`EmbeddedTarget`](#embeddedtarget) | Show the URL in an iframe inside the dashboard. |

### ExternalTarget

| Field | Type | Required | Limits |
| ----- | ---- | -------- | ------ |
| `url` | string | Yes | 1 to 2048 characters, pattern `^(https?://\|/)`. An absolute `http` or `https` URL, or a path on the dashboard's origin. Can contain [placeholders](#url-placeholders). |

The pattern only checks the start of the URL, because the URL can contain placeholders. The
dashboard also hides the entry if the URL starts with `//`, does not parse as an `http` or `https`
URL after placeholders are replaced, or, for a path, leaves the dashboard's origin.

### EmbeddedTarget

| Field | Type | Required | Limits |
| ----- | ---- | -------- | ------ |
| `url` | string | Yes | 1 to 2048 characters, pattern `^https?://`. Can contain [placeholders](#url-placeholders). Dashboard: must be on a different origin than the dashboard. |
| `access` | list of [`ExtensionAccess`](#extensionaccess) | No | Up to 32 items. Changes the page may ask for. Empty or missing: read-only, no consent dialog. |

The dashboard does not show an embedded extension whose URL, after placeholders are replaced, is on
the dashboard's own origin. Admission does not check this.

### ExtensionAccess

| Field | Type | Required | Limits |
| ----- | ---- | -------- | ------ |
| `resources` | list of [`GroupKind`](#groupkind) | Yes | 1 to 32 items. |
| `verbs` | list of strings | Yes | 1 to 3 items, each `create`, `patch` or `delete`. |

Reading the service's kinds is always allowed, so `get`, `list`, `watch` and `*` are not valid
verbs and are rejected at admission. A change also needs the user's consent and the user's own
permissions; see
[Declaring access and consent]({{< ref "/developer-platform/v1.3/guides/service-providers/ui-extensions/building-embedded-extensions#declaring-access-and-consent" >}}).

## Service.spec.ui.extensions

The extensions a `Service` (`core.kdp.k8c.io/v1alpha1`) shows, in this order.

| Field | Type | Required | Limits |
| ----- | ---- | -------- | ------ |
| `spec.ui.extensions` | list | No | Up to 16 items. Each combination of `kind` and `name` at most once. |
| `spec.ui.extensions[].kind` | string | Yes | `ServiceInstancePageButton` or `ServiceObjectContextMenu`. |
| `spec.ui.extensions[].name` | string | Yes | 1 to 253 characters. Name of the extension object. |

- KDP looks up each extension in the workspace of the `Service`, on every request.
- A reference that cannot be resolved, for example because the object does not exist, is skipped
  without an error. The other extensions are still shown.
- Several services can reference the same extension object.
- Consumers need no permission on the extension objects to see the entries.

## URL placeholders

The dashboard replaces these placeholders in `external.url` and `embedded.url` when it shows an
entry:

| Placeholder | Page button | Context menu | Value | Encoding | Entry hidden when |
| ----------- | ----------- | ------------ | ----- | -------- | ----------------- |
| `{{workspace}}` | Yes | Yes | Path of the current workspace, without the `root:` prefix, such as `acme:dev`. | Not encoded | The path contains characters other than `a-z`, `0-9`, `:` and `-`. |
| `{{connector}}` | Yes | Yes | ID of the Dex connector the user logged in through. | URI-encoded | The dashboard does not request the `federated:id` scope, so the value is unknown. |
| `{{objectKind}}` | No | Yes | Kind of the object. | URI-encoded | Used on a page button. |
| `{{objectName}}` | No | Yes | Name of the object. | URI-encoded | Used on a page button. |
| `{{objectNamespace}}` | No | Yes | Namespace of the object. | URI-encoded | Used on a page button, or the object is cluster-scoped. |

A placeholder without a value hides the entry; it is never replaced with an empty string. Other
text in double braces is not a placeholder and stays in the URL unchanged. For the `federated:id`
scope, see
[Dashboard Configuration]({{< ref "/developer-platform/v1.3/guides/platform-administration/dashboard-configuration" >}}).

## Error kinds

Operations of the [`@kubermatic/embed`](https://www.npmjs.com/package/@kubermatic/embed) client
reject with a `KdpEmbedError`. Its `kind` is derived from its `code`:

| Kind | Meaning |
| ---- | ------- |
| `boundary` | The dashboard refused the request before it reached the platform: out of the service's scope, not declared in `access`, or not allowed by the user. |
| `platform` | The platform rejected the request made with the user's credentials, or failed to handle it. |
| `transport` | The channel between the page and the dashboard failed. |
| `unknown` | A code this library version does not know, for example one added by a newer dashboard. |

The page and the dashboard speak a versioned protocol, currently `1.0`. They connect only if their
major versions match; otherwise `connect()` returns `version-mismatch`. The full list of codes and
the versioning rules are in the
[`@kubermatic/embed` README on npm](https://www.npmjs.com/package/@kubermatic/embed).

## Permissions

| ClusterRole | Access to `ui.kdp.k8c.io` |
| ----------- | ------------------------- |
| `kdp:owner` (Owner) | All verbs on all resources. |
| `kdp:services:manager` (Service Manager) | `get`, `list`, `watch`, `create`, `update`, `patch`, `delete` on all resources. |
| `kdp:services:viewer` (Service Viewer) | `get`, `list`, `watch` on all resources. Aggregated into `kdp:member`. |

## Related topics

- [UI Extensions]({{< ref "/developer-platform/v1.3/guides/service-providers/ui-extensions" >}})
- [Building Embedded Extensions]({{< ref "/developer-platform/v1.3/guides/service-providers/ui-extensions/building-embedded-extensions" >}})
- [Managing Resources]({{< ref "/developer-platform/v1.3/guides/platform-users/managing-resources#third-party-extensions" >}})
- [Dashboard Configuration]({{< ref "/developer-platform/v1.3/guides/platform-administration/dashboard-configuration" >}})
- [RBAC Metadata]({{< ref "/developer-platform/v1.3/references/rbac-metadata" >}})
- [`@kubermatic/embed` on npm](https://www.npmjs.com/package/@kubermatic/embed)
