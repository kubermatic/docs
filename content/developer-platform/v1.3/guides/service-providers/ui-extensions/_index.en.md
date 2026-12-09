+++
title = "UI Extensions"
weight = 7
+++

UI extensions let a service add its own entry points to the KDP dashboard: buttons on the page
that lists the service's objects, and entries in the menu of a single object. An entry either opens
a URL in a new browser tab or shows a page you host inside the dashboard.

Use extensions when consumers need something the dashboard cannot show from your resources alone,
such as a monitoring console, a web shell or a custom management page. To change how the dashboard
renders the forms and details of your own resources, use the
[UI Builder]({{< ref "/developer-platform/v1.3/guides/service-providers/ui-builder" >}}) instead.

## Kinds of extensions

Extensions are objects in the `ui.kdp.k8c.io/v1alpha1` API group. There are two kinds:

| Kind | Dashboard label | Where it appears |
| ---- | --------------- | ---------------- |
| `ServiceInstancePageButton` | Page button | A button in the header of the service's object list, next to **Create**. |
| `ServiceObjectContextMenu` | Context menu | An entry in an object's context menu, in the object list and on the object's details page. |

Up to three page buttons are shown in the header. With more than three, the first two are shown
and the rest move into a **More** menu.

![Page buttons in the header of a service's object list](extension-page-buttons.png?classes=shadow,border "Two page buttons next to Create, and two more in the More menu")

A context menu entry is shown for every kind of object the service offers, unless you limit it with
`spec.resources`. Each item is a `group` and `kind`; an empty or missing `group` means the core API
group. An empty or missing list means every kind.

![Context menu entry of an object](extension-context-menu.png?classes=shadow,border "The Open Console entry in the menu of a Queue object")

Both kinds have a `title` (1 to 64 characters) shown as the label and an optional `description`
(up to 256 characters) shown as a tooltip.

## Targets

`spec.target` sets what happens when a user clicks the entry. Set exactly one of:

- **`external`**: opens the URL in a new browser tab. The entry shows an arrow icon. The URL must
  start with `http://` or `https://`, or be a path on the dashboard's own origin starting with `/`.
- **`embedded`**: shows the URL in an iframe inside the dashboard. The entry shows a dashboard
  icon. The URL must be an absolute `http://` or `https://` URL on a different origin than the
  dashboard. The dashboard does not show an embedded extension served from its own origin.

An embedded page can read and change the user's service objects through the dashboard, using the
`@kubermatic/embed` library. `spec.target.embedded.access` declares which changes it may ask for:
the verbs `create`, `patch` and `delete` on a list of resources. Reading is always allowed and is
not declared. If access is declared, the dashboard asks the user which of it to grant before the
page loads.

How to build an embedded page, including the headers your server must send and how consent works,
is covered in
[Building Embedded Extensions]({{< ref "/developer-platform/v1.3/guides/service-providers/ui-extensions/building-embedded-extensions" >}}).

URLs can be up to 2048 characters long and can contain [placeholders](#url-placeholders). All
fields, limits and URL rules are listed in the [UI Extensions reference]({{< ref "/developer-platform/v1.3/references/ui-extensions" >}}).

## Defining extensions

A page button that opens a status page in a new tab:

```yaml
apiVersion: ui.kdp.k8c.io/v1alpha1
kind: ServiceInstancePageButton
metadata:
  name: status-page
spec:
  title: Status
  description: Current status of the Example Queues platform.
  target:
    external:
      url: "https://status.provider.example/queues?workspace={{workspace}}"
```

A context menu entry that opens a console for a single `Queue` object inside the dashboard, and may
update and delete queues:

```yaml
apiVersion: ui.kdp.k8c.io/v1alpha1
kind: ServiceObjectContextMenu
metadata:
  name: queue-console
spec:
  title: Open Console
  description: Inspect messages and consumers of this queue.
  resources:
    - group: queues.provider.example
      kind: Queue
  target:
    embedded:
      url: "https://console.provider.example/queues/{{objectNamespace}}/{{objectName}}"
      access:
        - resources:
            - group: queues.provider.example
              kind: Queue
          verbs: ["patch", "delete"]
```

Both kinds are cluster-scoped. Create them in the workspace that holds your `Service`.

## Adding extensions to a service

A service shows only the extensions it lists in `spec.ui.extensions`, in the order they are listed:

```yaml
apiVersion: core.kdp.k8c.io/v1alpha1
kind: Service
metadata:
  name: queues.provider.example
spec:
  # ...
  ui:
    extensions:
      - kind: ServiceInstancePageButton
        name: status-page
      - kind: ServiceObjectContextMenu
        name: queue-console
```

- A service can list up to 16 extensions.
- Each combination of `kind` and `name` can be listed only once.
- KDP looks up the extensions in the workspace of the `Service`. Extensions from other workspaces
  can't be used.
- Several services in the same workspace can list the same extension.
- If a listed extension does not exist, KDP skips it without an error. The other extensions are
  still shown.

## Managing extensions in the dashboard

Open **Services -> Extensions** in the sidebar of the organisation that owns your services. The
page lists the extensions in the workspace with their kind, title, target, URL and the services
that use them (**Used by**).

![Extensions list](extensions-list.png?classes=shadow,border "Services -> Extensions with a context menu entry and a page button")

- Click **Create Extension** and choose the **Kind** (Page button or Context menu), a **Name**,
  **Title**, optional **Description**, the **Target** (External or Embedded) and the **URL**. The
  buttons below the URL insert placeholders. For a context menu entry, **Resources** limits the
  kinds of objects that show it. For an embedded target, **Add access entry** declares the
  resources and verbs the page may change.
- Choose **Edit** or **Delete** in an extension's row menu (**...**). The kind and name can't be
  changed after creation.

![Create Extension form](extension-create-form.png?classes=shadow,border "Form for an embedded context menu entry with resources and an access entry")

To add extensions to a service, open the service's create or edit form. The **Extensions** section
lists the extensions in the workspace. Select up to 16. If the service lists an extension that no
longer exists, the form shows it under **Extensions not found**, where you can remove it.

## Permissions

The **Service Manager** role (`kdp:services:manager`) can create, change and delete all
`ui.kdp.k8c.io` resources in the workspace. The **Service Viewer** role (`kdp:services:viewer`)
can only read them. Without permission to list extensions, the **Extensions** section of the
service form is replaced by a notice and the service's extensions are kept unchanged.

## URL placeholders

The dashboard replaces these placeholders in `url` when it shows an entry:

| Placeholder | Value | Encoding |
| ----------- | ----- | -------- |
| `{{workspace}}` | The path of the consumer's current workspace without the `root:` prefix, such as `acme:dev`. | Not encoded |
| `{{connector}}` | The ID of the Dex connector the user logged in through. | URI-encoded |
| `{{objectKind}}` | The kind of the object. Context menu only. | URI-encoded |
| `{{objectName}}` | The name of the object. Context menu only. | URI-encoded |
| `{{objectNamespace}}` | The namespace of the object. Context menu only. | URI-encoded |

If a URL uses a placeholder that has no value, the dashboard hides the entry instead of inserting
an empty string. This happens when:

- a page button uses `{{objectKind}}`, `{{objectName}}` or `{{objectNamespace}}`, because it has
  no object;
- a context menu entry uses `{{objectNamespace}}` on a cluster-scoped object;
- the URL uses `{{connector}}` and the dashboard does not request the `federated:id` scope (see
  [Dashboard Configuration]({{< ref "/developer-platform/v1.3/guides/platform-administration/dashboard-configuration" >}}));
- the workspace path contains characters other than lowercase letters, digits, `:` and `-`.

Other text in double braces is not a placeholder and stays in the URL unchanged.

## Related topics

- [UI Extensions reference]({{< ref "/developer-platform/v1.3/references/ui-extensions" >}})
- [Configuring Services]({{< ref "/developer-platform/v1.3/guides/service-providers/configuring-services" >}})
- [UI Builder]({{< ref "/developer-platform/v1.3/guides/service-providers/ui-builder" >}})
- [Managing Resources]({{< ref "/developer-platform/v1.3/guides/platform-users/managing-resources" >}})
- [RBAC]({{< ref "/developer-platform/v1.3/introduction/concepts/rbac" >}})
- [Members and Roles]({{< ref "/developer-platform/v1.3/guides/platform-users/members-and-roles" >}})
