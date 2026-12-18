+++
title = "Upgrade Guides"
date = 2026-06-13T09:00:00+02:00
weight = 10
description = "Best practices for upgrading SecureGuard components — OpenBao snapshots, ESO CRD upgrades, and rolling updates for the UI, proxy, and SG Agent."
+++

Keeping SecureGuard updated ensures you have the latest security patches for OpenBao, Dex, ESO, and the UI components. This guide outlines the best practices for upgrading a production deployment.

## General Upgrade Path

Because SecureGuard is deployed via Helm, upgrades follow the standard Helm release lifecycle.

{{% notice note %}}
OCI-based Helm charts do not require `helm repo add` or `helm repo update`. Simply run `helm upgrade` with the registry URL.
{{% /notice %}}

1. **Read the notes for your target version** under [Version-Specific Notes](#version-specific-notes) below. They list the breaking changes and the manual steps an upgrade needs.
2. **Take an OpenBao snapshot** (see below) — this is mandatory, not optional, if you run the bundled OpenBao. Also read the [secure-defaults notes](#0100--secure-chart-defaults-action-required) below: some upgrades now fail until you set new values.
3. **Execute the Upgrade**, passing your own values file (for example the `values-secureguard.yaml` from the [production install example]({{< ref "../installation/#production-install-example" >}})) to preserve your HA, ingress, and IDP configurations. The chart does not ship a `values-production.yaml`.
   ```bash
   helm upgrade secureguard oci://quay.io/kubermatic/helm-charts/secureguard \
     --version 0.10.0 \
     -f values-secureguard.yaml \
     --set auth.oidc.clientSecret='<oidc-client-secret>' \
     --namespace secureguard-system \
     --timeout 10m
   ```
   Pin the chart with `--version`. If you also pin image tags in your values, note that a release pushes only its `vX.Y.Z` tag and `latest`. There are no `vX` or `vX.Y` tags, so a value pinned to `v0` stays on 0.9.x.
4. **Verify**: all pods `Running`, dashboard reachable, OpenBao unsealed, a spot-check ExternalSecret still `Synced`.

If the upgrade fails, roll back the release and — only if data was affected — restore the snapshot:

```bash
helm rollback secureguard --namespace secureguard-system
```

## Pre-Upgrade Requirement: OpenBao Backups (Snapshots)

{{% notice warning %}}
**CRITICAL:** Before performing any upgrade, especially one that bumps the OpenBao major/minor version, you MUST take a snapshot of the OpenBao integrated storage (Raft). Failure to do so risks catastrophic data loss if the upgrade fails.
{{% /notice %}}

{{% notice info %}}
**Also back up the unseal-keys Secret.** With the default self-initialization, the Shamir unseal key shares live in the `<fullname>-openbao-keys` Secret (`<fullname>` is `<release>-secureguard`, or `<release>` if the release name already contains `secureguard`). A Raft snapshot is useless without the keys to unseal a restored cluster, so back up both together:

```bash
kubectl get secret secureguard-openbao-keys -n secureguard-system -o yaml > openbao-keys-backup.yaml
```
{{% /notice %}}

1.  Authenticate to OpenBao with a privileged token. Under self-initialization the root token was revoked after bootstrap, so obtain a break-glass token via `bao operator generate-root` (using the stored unseal keys) or use a token from a configured auth method:
    ```bash
    kubectl exec -it secureguard-openbao-0 -n secureguard-system -- /bin/sh
    bao login <root-or-admin-token>
    ```

2.  Trigger the snapshot and save it locally:
    ```bash
    bao operator raft snapshot save /tmp/backup.snap
    ```

3.  Copy the snapshot out of the pod to secure cold storage:
    ```bash
    kubectl cp secureguard-system/secureguard-openbao-0:/tmp/backup.snap ./vault_backup_$(date +%F).snap
    ```

### Restoring a Snapshot

If an upgrade corrupts the OpenBao data or you need to recover to a known-good state:

1.  Copy the snapshot back into the (unsealed) leader pod:
    ```bash
    kubectl cp ./vault_backup_2026-06-13.snap secureguard-system/secureguard-openbao-0:/tmp/restore.snap
    ```
2.  Authenticate and restore (the self-init root token is revoked — use a break-glass token from `bao operator generate-root`, or a token from a configured auth method):
    ```bash
    kubectl exec -it secureguard-openbao-0 -n secureguard-system -- /bin/sh
    bao login <root-or-admin-token>
    bao operator raft snapshot restore /tmp/restore.snap
    ```
    Use `restore -force` when restoring into a **fresh** cluster whose auto-unseal keys or cluster identity differ from the snapshot's origin — and be aware you then need the *original* unseal/recovery keys to complete the restore.
3.  Verify: `bao status` shows unsealed, and a known secret path reads back correctly.

{{% notice tip %}}
Test the restore procedure regularly on a scratch cluster — a backup that has never been restored is not a backup.
{{% /notice %}}

## Component Specifics

### Upgrading OpenBao

When Helm updates the OpenBao StatefulSet image version, Kubernetes does not restart the OpenBao pods: the StatefulSet uses the `OnDelete` update strategy, so a pod is replaced only when you delete it. Delete the pods one at a time, and wait for each new pod to rejoin the cluster and unseal before you delete the next one.

*   **HA Clusters (Raft)**: Watch each replacement carefully. Deleting the leader triggers leader election. Ensure that the cluster remains quorate throughout.
*   **Shamir self-init (default)**: A replaced pod comes back **sealed**. The unseal CronJob (`openbao.init.unsealCronJob.enabled`, on by default) re-unseals it, or a crashed or rescheduled pod, within one schedule interval (5 minutes by default). The self-initialization hook Job also unseals every node on each `helm upgrade`. With the CronJob turned off, the pod stays sealed until the next upgrade. KMS auto-unseal needs neither.
*   **KMS Auto-Unseal**: If you have configured KMS auto-unseal (`openbao.init.enabled=false` + a `seal` stanza), the pods will automatically unseal and rejoin the cluster upon starting — no operator intervention needed.
*   **Fully manual unseal**: If you run without self-init or KMS, you must manually execute the `bao operator unseal` commands on each newly started pod *before* you delete the next one.

### Upgrading the External Secrets Operator (ESO) CRDs

The bundled ESO sub-chart ships its CRDs as templates (`external-secrets.installCRDs`, default `true`), so `helm upgrade` updates them to the version the chart packages. Do not apply the upstream CRD bundle by hand: it can install a version that does not match the chart.

1. If you set `external-secrets.installCRDs=false` and manage the CRDs yourself, apply the CRDs of the ESO version the new chart packages before you upgrade.
2. Make the new release selectable in the dashboard. With the starter catalog
   enabled (Enterprise and Enterprise Advanced editions, `esoCatalog.enabled`, the
   default), `helm upgrade` refreshes the catalog and removes versions the new
   chart no longer ships. If you need a release the catalog does not contain, or
   you set `esoCatalog.enabled=false`, apply your own `ESOVersion` CR (and move the
   `latest: true` flag onto it). See [Advanced Configuration → ESO Version Catalog]({{< ref "../advanced-configuration/#eso-version-catalog-esoversion-crd" >}}).
   Only ESO `v2.0.0` and newer are supported.

   If you applied `k8s/samples/eso-deployments/esoversions.yaml` by hand before
   the chart shipped the starter catalog, those objects have no catalog label:
   the Job skips them and never updates or prunes them. To hand them over to the
   chart, label only the entries whose names match catalog entries, then run
   `helm upgrade`:

   ```bash
   kubectl label esoversion <name> app.kubernetes.io/managed-by=secureguard-eso-catalog
   ```

   {{% notice warning %}}
   A labelled `ESOVersion` that is not in the catalog is deleted on the next
   upgrade. Never label your own custom CRs.
   {{% /notice %}}

### Upgrading the SecureGuard UI and Proxy

The React UI and **Go proxy** are stateless applications deployed as standard Kubernetes Deployments. Helm will perform a standard rolling rollout of the new ReplicaSets, ensuring zero-downtime availability of the dashboard during the upgrade.

### Upgrading the SG Agent Controller

The SG Agent Controller (`agent/`) is a Go controller-runtime binary deployed as a Kubernetes Deployment. It follows the same rolling update pattern as the proxy — Helm will perform a standard rolling rollout of the new ReplicaSet. Running more than one replica needs `sgAgent.leaderElect=true` (see [More than one SG Agent replica requires leader election](#more-than-one-sg-agent-replica-requires-leader-election-action-required)). Otherwise no special migration steps are required; the controller is stateless and will automatically resume reconciliation of SGAgent and ESODeployment resources after restart.

## Version-Specific Notes

Always check the release notes of the exact chart version you are moving to.

### 0.10.0 — secure chart defaults (action required)

These changes remove insecure defaults from the chart. Several make `helm install` or `helm upgrade` **fail** until you set a value, so read this section **before** you upgrade, and run the upgrade against a non-production copy first. All of them ship in 0.10.0; also read the [other 0.10.0 changes](#0100--sign-out-dex-restart-service-accounts-and-poddisruptionbudget-action-required) below.

Quick checklist for an existing release:

1. Set `auth.oidc.clientSecret` (or `auth.existingSecret`).
2. If you sign in with the chart's static Dex admin, set `dex.staticAdmin.enabled=true`; otherwise configure a Dex connector.
3. If the release runs the bundled OpenBao, set `openbao.enabled=true`.
4. Remove the values that no longer exist (see below).
5. Stop passing `-f values-production.yaml`; the file is gone.
6. Decide who gets access in OpenBao, and whether you want the reconcile CronJob.
7. Rename any reference to the Gateway listener `https` and create or issue the per-host certificate Secrets, if you use a chart-created Gateway with HTTPS.
8. Remove `eso.installCRDs=false` (use `external-secrets.installCRDs`), do not switch `external-secrets.installCRDs` to `false` in the same upgrade that first installs this version, and plan the manual ESO CRD cleanup if you ever uninstall.
9. Make sure the cluster runs Kubernetes 1.30 or newer, and label or prepare the SG Agent's older ESO and Reloader Deployments (see [the SG Agent's admission policies](#the-sg-agents-admission-policies-action-required)).
10. Run `helm upgrade` with `--timeout 10m` or more. If you use KMS auto-unseal, keep `openbao.init.enabled=false`; the unseal CronJob is not needed then.
11. After the upgrade, re-run the Add Cluster setup commands on clusters registered With Agent.

#### OIDC client secret is required

- **Who is affected:** every install and upgrade that sets neither `auth.oidc.clientSecret` nor `auth.existingSecret`. Such an install previously rendered an empty client secret, so the proxy started without one and OIDC login could not work. The proxy binary also lost its built-in default client secret and refuses to start without `OIDC_CLIENT_SECRET`.
- **Error:** `auth.oidc.clientSecret is required (or set auth.existingSecret)`
- **Fix:** set a value, for example `--set auth.oidc.clientSecret="$(openssl rand -hex 32)"`, or reference your own Secret with `auth.existingSecret` (then add the matching `SECUREGUARD_OIDC_CLIENT_SECRET` entry to `dex.envVars`; the chart prints the snippet if it is missing). Keep the value and pass the same one on later upgrades.

#### Dex static admin and password database are off by default

- **Who is affected:** releases that signed in with the built-in `admin@secureguard.local` user, and any install with Dex enabled and no other login method.
- **Error:** `Dex has no login method: nobody could sign in. Set dex.config.connectors (recommended), or dex.staticAdmin.enabled=true for a demo, or dex.config.enablePasswordDB=true with dex.config.staticPasswords. To use your own IdP instead, set dex.enabled=false and auth.oidc.issuerUrl.`
- **Fix:** configure a connector in `dex.config.connectors` (recommended). For a demo only, set `dex.staticAdmin.enabled=true`. Releases that relied on the default admin must set `dex.staticAdmin.enabled=true` **before** upgrading, or sign-in stops working. The check does not apply when `dex.enabled=false`. See [Security Hardening → Static Admin User]({{< ref "../security-hardening/#static-admin-user-demo-only" >}}).

#### OpenBao opt-in and no default ESO store

- **Who is affected:** every release that runs the bundled OpenBao, and every release that used the `openbao-backend` ClusterSecretStore.
- **What changed:** `openbao.enabled` now defaults to `false`. The chart no longer creates the `openbao-backend` ClusterSecretStore, the `eso-read` policy or the `eso-role` Kubernetes-auth role in OpenBao (the KV v2 mount at `secret/` is still enabled). ESO and OpenBao are independent now: create your own store and your own OpenBao role. The values `eso.vaultSecretStore`, `openbao.kubernetesAuth.roleName`, `.policies`, `.serviceAccounts`, `.namespaces` and `openbao.publicUrl` were removed.
- **Upgrade guard error:** upgrading a release that already runs the bundled OpenBao without `openbao.enabled=true` would delete its StatefulSet, so the chart refuses:
  `Release "<release>" already runs the bundled OpenBao (StatefulSet "<name>"), and openbao.enabled is now false by default, so this upgrade would remove it.` followed by the two ways out. To keep OpenBao, set `openbao.enabled=true` in your values. To remove it on purpose, set `openbao.allowRemoval=true`. The chart does not delete the persistent volume claims or the `<fullname>-openbao-keys` Secret; the claims also survive the StatefulSet's deletion unless you set `openbao.server.persistentVolumeClaimRetentionPolicy.whenDeleted: Delete`.
- **Removed-values error:** `<values> has/have been removed. The chart no longer creates the openbao-backend ClusterSecretStore or the eso-read policy and eso-role; create your own SecretStore and OpenBao role for External Secrets Operator, and remove these values.` Delete those keys from your values file.
- **Caveats:**
  - The upgrade guard uses Helm's `lookup`, which returns nothing under `helm template`, `helm upgrade --dry-run=client`, and in GitOps tools that render the chart offline (for example Argo CD or Flux rendering without cluster access). In those setups **there is no guard**: the render succeeds and the OpenBao StatefulSet is removed when the manifests are applied. Set `openbao.enabled=true` explicitly in your values **before** you move such a release to the new chart.
  - The removed-values check runs only when `openbao.enabled=true`. With OpenBao off, a leftover `eso.vaultSecretStore` or similar key is ignored without an error, so clean your values file anyway.
- **What stays behind:** the chart does not delete what an earlier release created. The `eso-read` policy and `eso-role` in OpenBao stay, so the ESO ServiceAccount keeps read access to `secret/*`, and the `openbao-backend` ClusterSecretStore stays in the cluster. Once your own store and role are in place, remove them if you do not want that access:
  ```bash
  bao delete auth/kubernetes/role/eso-role
  bao policy delete eso-read
  kubectl delete clustersecretstore openbao-backend
  ```
- To keep a dashboard link on your own store, annotate it with `secureguard.io/external-url` set to an `http(s)` URL.

#### OpenBao OIDC users get only the default policy

- **Who is affected:** users who sign in to OpenBao through Dex. The chart no longer writes the `secureguard-user` policy, which let every signed-in user read and list all secrets under `secret/`. The OIDC role `auth/oidc/role/secureguard` now grants only OpenBao's built-in `default` policy, and the config Job verifies that the role's policies include `default`.
- **Fix:** after the upgrade, give people access yourself: create your own OIDC role (for example with `bound_claims` on a Dex group), or attach policies to the user's identity entity or group in OpenBao. **Do not edit `auth/oidc/role/secureguard`**: the config Job rewrites it on every install and upgrade, which resets it to `default`. See [OpenBao User Guide → Granting users access]({{< ref "../openbao-basics/#granting-users-access" >}}).
- **Leftover policy:** an existing OpenBao keeps the `secureguard-user` policy that an earlier release wrote. The chart does not delete it. If nothing of yours uses it, delete it: `bao policy delete secureguard-user`.

#### OpenBao reconcile CronJob is opt-in and create-only; dev mode cannot be exposed

- **Reconcile CronJob:** `openbao.config.reconcile.enabled` now defaults to `false`, so the chart renders no `<fullname>-openbao-config-reconcile` CronJob unless you set it to `true`. When it is on, it only **creates what is missing** (the KV `secret/` mount, the OIDC auth mount, the OIDC config and the OIDC role) and leaves existing objects alone, so your edits in OpenBao are no longer overwritten every few minutes. It never gets the bootstrap token, so it cannot restore the Kubernetes auth config, the `admin` policy or the chart admin role. The post-install/upgrade hook Job still writes the chart's values on every install and upgrade.
- **Stricter install hook:** with the CronJob off, the post-install hook fails the release when OpenBao cannot reach Dex within `openbao.oidc.discoveryTimeoutSeconds` (default 60), and the release fails (on install Helm reports `INSTALLATION FAILED: failed post-install`). Raise the timeout, or make Dex reachable first (DNS and certificate ready). With the CronJob on, `openbao.oidc.failOnUnreachable` (default `false`) decides: the release succeeds and the CronJob retries, failing its runs until OIDC is configured.
- **Dev mode guard:** the chart no longer renders `openbao.server.dev.enabled` together with an Ingress, a Gateway route, the sub-chart's own ingress or route, a `LoadBalancer` Service, `hostNetwork` or `openbao.extraObjects`. The error reads `openbao.server.dev.enabled cannot be combined with <setting>: dev-mode OpenBao is unsealed with a well-known dev root token and must stay cluster-internal. Disable dev mode or remove the exposure.` Disable dev mode or remove the exposure; `NodePort` remains allowed. There is no override.

#### OpenBao admin role moves to a dedicated account

- **Who is affected:** installs that use the bundled OpenBao and initialised it with an earlier chart version. New installs are not affected. The chart now binds the `secureguard-admin` Kubernetes-auth role to the `<fullname>-openbao-ops` ServiceAccount with audience `openbao`, instead of the proxy ServiceAccount. The init Job writes that role only on the first initialisation, so an existing install keeps the old binding until you rebind it.
- **What you will see:** `helm upgrade` fails in the post-upgrade config hook. The Job log (`kubectl -n <namespace> logs job/<fullname>-openbao-config`) shows `Kubernetes-auth login as role secureguard-admin failed` followed by the exact commands for your release. The Job keeps retrying until the Helm timeout, so the failure can take several minutes to appear.
- **Fix:** the root token was revoked at init, so first log in with the account the role is still bound to (the proxy ServiceAccount, shown in the Job log), then rebind the role with the token that returns. Run these from a shell with `bao` pointed at your OpenBao (for example inside the pod with `kubectl exec`):

  ```shell
  kubectl -n <namespace> create token <proxy-serviceaccount> | bao write -field=token auth/kubernetes/login role=secureguard-admin jwt=-
  export BAO_TOKEN=<the token printed above>
  bao write auth/kubernetes/role/secureguard-admin \
    bound_service_account_names=<fullname>-openbao-ops bound_service_account_namespaces=<namespace> \
    audience=openbao token_policies=admin token_ttl=15m token_max_ttl=15m token_no_default_policy=true
  ```

  Then run `helm upgrade` again. Use the command printed in your own Job log if it differs (for example if you changed `openbao.kubernetesAuth.chartRole.policies`). If you no longer have a way to log in, generate a break-glass token with `bao operator generate-root` and the stored unseal keys.
- **If the init Job fails to write the role:** a failed write now fails the Job with `could not write ... the Kubernetes-auth bootstrap is incomplete`. The root token existed only inside that Job, so nobody can use it, but it is still valid and does not expire. Generate a root token with `bao operator generate-root`, write the object by hand, then find the orphaned root token with `bao list auth/token/accessors` and revoke it with `bao token revoke -accessor`.

#### OpenBao sign-in uses its own Dex client; the CLI callback is opt-in (action required)

- **Who is affected:** installs with the bundled OpenBao and Dex (`openbao.enabled=true`, `dex.enabled=true`, `openbao.oidc.enabled=true`, the default for OIDC).
- **What changes:**
  - Dex gets a second static client, `openbao.oidc.clientId` (default `openbao`). OpenBao's OIDC configuration and the `secureguard` role use that client and the audience `openbao` instead of the dashboard's `secureguard`. The config hook rewrites both on `helm upgrade`.
  - The client secret is generated into the `<fullname>-openbao-oidc` Secret, key `openbao-oidc-client-secret`. It is kept on uninstall and reused on upgrade. With `auth.existingSecret`, add the key named by `auth.existingSecretKeys.openbaoOidcClientSecret` to that Secret first, and add a `dex.envVars` entry named `SECUREGUARD_OPENBAO_OIDC_CLIENT_SECRET` that reads that key from the same Secret; the render fails without it.
  - Dex restarts during the upgrade, before the OpenBao config hook runs.
  - If `openbao.oidc.clientId` equals `auth.oidc.clientId` or a client in `dex.config.staticClients`, the chart fails to render with a message naming the clash; choose another id.
  - `http://localhost:8250/oidc/callback` is no longer allowed on the OpenBao Dex client or role. The UI callback is still added from `openbaoIngress.host`, and from `gateway.hostnames.openbao` when the chart creates an HTTPS Gateway and `routes.openbao.enabled` is true.
  - OpenBao rejects an OIDC role without a redirect URI, so the chart now fails the render when OpenBao OIDC is on with Dex and none of `openbaoIngress.host`, a chart-created HTTPS Gateway that routes OpenBao (`gateway.hostnames.openbao` with `routes.openbao.enabled`) or `openbao.oidc.allowedRedirectURIs` is set. The error names all three and `openbao.oidc.enabled=false`. If you relied on the CLI callback alone, set one of these before upgrading.
  - The role is always written with `allowed_redirect_uris`, so an upgrade replaces the list on the existing role and the old CLI callback is removed from it.
- **Fix:** if you sign in with `bao login -method=oidc`, add the callback to your values and upgrade again:

  ```yaml
  openbao:
    oidc:
      allowedRedirectURIs: ["http://localhost:8250/oidc/callback"]
  ```

  Entries must be absolute `http` or `https` URIs without quotes, `$`, backticks or backslashes; anything else fails the render. Any process on the user's machine that listens on port 8250 can receive an authorization code, so allow it only where you need it. If you configured OpenBao's OIDC by hand, point it at the new client: see [OpenBao User Guide]({{< ref "../openbao-basics/" >}}).

#### OpenBao bootstrap token for installs without the init Job

- **Who is affected:** installs with the bundled OpenBao and `openbao.init.enabled=false` (for example KMS auto-unseal).
- **What changes:** the chart no longer assumes the root token `root`. For the first bootstrap, create a Secret that holds an OpenBao admin token in the release namespace and set `openbao.config.tokenSecret.name` (and `key`, default `token`). The config hook Job then enables Kubernetes auth if needed and writes the `admin` policy and the `secureguard-admin` role, bound to the `<fullname>-openbao-ops` ServiceAccount. Without the Secret the hook logs in as the `<fullname>-openbao-ops` ServiceAccount, so the role must already exist; a first bootstrap fails with a message that points to this setting. The reconcile CronJob never gets the token.
- **Handle the token as an admin credential:** the proxy Role, the agent and federation Roles (when enabled) and the bundled ESO controller can read Secrets in the release namespace; the ESO controller reads them cluster-wide unless you set `external-secrets.scopedRBAC=true`. Create the Secret right before the install, delete it afterwards and unset `openbao.config.tokenSecret.name`. If you delete the Secret and leave the value set, the hook falls back to the ServiceAccount login.
- **Existing installs:** with the token set, the hook overwrites an existing `admin` policy and `secureguard-admin` role, so a role that is still bound to the proxy account is rebound to the ops account. This also resets any manual change to that policy or role. Without the token, the hook leaves the role alone: use the rebind steps in [OpenBao admin role moves to a dedicated account](#openbao-admin-role-moves-to-a-dedicated-account).

#### More than one SG Agent replica requires leader election (action required)

- **Who is affected:** anyone who sets `sgAgent.replicaCount` above `1` without `sgAgent.leaderElect=true`. Without leader election every replica reconciles the same ESODeployments, so the chart now fails the render instead of deploying it.
- **Fix:** set `sgAgent.leaderElect=true`, or set `sgAgent.replicaCount=1`.
- **Rollout:** with leader election off (the default), the agent Deployment now rolls out with `maxSurge: 0` and `maxUnavailable: 1`, so the old agent stops before the new one starts. To use your own update strategy, set `sgAgent.strategy`. If you switch an existing agent Deployment to `Recreate` on a release installed with Helm 4 (server-side apply), run that upgrade once with `helm upgrade --server-side=false`.
- **Scheduling:** `sgAgent` and `federation` now have their own `nodeSelector`, `tolerations`, `affinity`, `priorityClassName`, `topologySpreadConstraints` and `terminationGracePeriodSeconds` values. The top-level keys apply to the dashboard only.

#### Gateway HTTPS listeners are per hostname (action required)

- **Who is affected:** installs with `gateway.enabled=true`, `gateway.create=true` and `gateway.listeners.https.enabled=true`.
- **What changed:** the chart used to render one hostname-less HTTPS listener named `https` for up to three hosts, so cert-manager's Gateway integration, which skips listeners without a hostname, issued nothing. It now renders one listener per distinct host of an enabled route: `https-dashboard`, `https-dex` (only when Dex has its own host) and `https-openbao`, each with its hostname and its own certificate Secret. Each HTTPRoute attaches to the listener of its host.
- **What you must do:** change anything of your own that references the listener name `https` (your HTTPRoutes, policies) to the new names. If `gateway.listeners.https.certificateRefs` is empty, create the Secrets `<fullname>-dashboard-tls`, `<fullname>-dex-tls` and `<fullname>-openbao-tls` (only those for listeners that are rendered), or let cert-manager issue them from `gateway.annotations`. A `certificateRefs` value you already set is applied to every listener unchanged. Details: [Installation → Gateway API]({{< ref "../installation/#gateway-api-instead-of-ingress" >}}).
- **Render failure:** with HTTPS on and no enabled route with a hostname, the render now fails instead of producing a Gateway with no TLS listener.

#### `helm uninstall` keeps the ESO CRDs; `eso.installCRDs` is removed (action required)

- **Old behaviour:** the `external-secrets` sub-chart only reads values under its own name, so the old `eso.installCRDs` was never read. The ESO CRDs were always installed without `helm.sh/resource-policy: keep`, so `helm uninstall` deleted them and, with them, every ExternalSecret, SecretStore, ClusterSecretStore and PushSecret in the cluster.
- **New behaviour:** the chart sets `external-secrets.crds.annotations` to `helm.sh/resource-policy: keep`, so `helm uninstall` leaves the ESO CRDs and every custom resource of those kinds in the cluster. To remove them, follow [Uninstalling]({{< ref "../installation/#uninstalling" >}}).
- **Values:** `eso.installCRDs` is removed. Setting it to `false` **fails the render** with a message naming `external-secrets.installCRDs`; `true` is accepted, because it is what the sub-chart does anyway and `helm upgrade --reuse-values` carries it over from the previous release. Set `external-secrets.installCRDs` instead. `eso.enabled` stays: it is the switch for the bundled ESO. Every other value of the ESO sub-chart goes under `external-secrets.*` (for example `external-secrets.resources`), not under `eso.*`.
- **Resources:** the three bundled ESO Deployments (controller, webhook, cert controller) now request `10m` CPU and `32Mi` memory, with no limits. Override them under `external-secrets.resources`, `external-secrets.webhook.resources` and `external-secrets.certController.resources`.
- **Existing releases:** the annotation is added to the CRDs on the next `helm upgrade`. Until then, an uninstall still deletes them.
- **Two steps if you manage the CRDs yourself:** do not set `external-secrets.installCRDs=false` in the same upgrade that first installs this version. Helm then removes the CRDs of the older release, and every ExternalSecret, SecretStore, ClusterSecretStore and PushSecret goes with them. Upgrade once with `external-secrets.installCRDs=true` (the default), then set it to `false` in a later upgrade.
- **Reinstalling:** the kept CRDs still name the release that installed them. Installing again with the same release name and namespace works and Helm adopts them. Installing under a different release name or namespace is refused with `invalid ownership metadata` until you delete the CRDs, as described in [Uninstalling]({{< ref "../installation/#uninstalling" >}}).
- **Before `helm uninstall`:** delete your ExternalSecrets while ESO still runs. They carry a finalizer that only the ESO controller clears, so deleting a namespace that still holds one, after the uninstall, hangs.

#### OpenBao Dex discovery with a private CA

- **Who is affected:** nobody has to act. New optional values `openbao.oidc.discoveryCA.existingSecret` and `openbao.oidc.discoveryCA.key` (default `ca.crt`) let OpenBao trust a private CA for the Dex issuer. See [Installation → Dex issuer with a private CA]({{< ref "../installation/#dex-issuer-served-by-a-private-ca" >}}). With the value unset, the rendered config Job, CronJob and script are unchanged.

#### OpenBao init Job is bounded and the unseal CronJob is on by default (action required)

- **Who is affected:** installs that let the chart initialise OpenBao (`openbao.enabled=true`, `openbao.init.enabled=true`, not dev mode).
- **Unseal CronJob on by default:** `openbao.init.unsealCronJob.enabled` now defaults to `true`, so the chart renders the CronJob and the read-only Role that lets it read the unseal-keys Secret. The OpenBao StatefulSet uses the `OnDelete` update strategy and a Shamir-sealed node comes back sealed, so a restarted Raft node used to stay sealed until the next `helm upgrade`. The CronJob (schedule `*/5 * * * *` by default) unseals it. It is not needed with KMS auto-unseal (use `openbao.init.enabled=false`, as before; the CronJob is not rendered then). It is never rendered in dev mode.
- **The init Job fails instead of hanging:** it runs once (`backoffLimit: 0`) with a 10 minute deadline (`activeDeadlineSeconds: 600`), and every wait inside it has its own limit. Run `helm install` and `helm upgrade` with `--timeout 10m` or more, because the hook is part of the Helm operation and a shorter timeout can end the operation before the Job finishes or reports its error.
- **It refuses to overwrite unseal keys:** if OpenBao is not initialised but the unseal-keys Secret already holds key shares, the Job stops and does not initialise. If OpenBao is initialised but the Secret is missing or holds no shares, the Job stops with restore instructions. Both messages and their recovery steps are in [Troubleshooting → OpenBao Issues]({{< ref "../troubleshooting/#install-or-upgrade-fails-in-the-openbao-init-job-error-lines" >}}).
- **Root token:** it is now revoked after every first initialisation, including when the Kubernetes auth bootstrap is off. A failed bootstrap step stops the Job before the revoke, so the root token stays valid until you revoke it by hand (see the failed-write note above).
- **Order inside the Job:** it unseals node 0, waits for it to be active, bootstraps Kubernetes auth and revokes the root token, and only then unseals the other nodes. The token exists only in the Job, so a slow or stuck node no longer leaves it unrevoked. If a later node fails to unseal, the Job exits non-zero with the bootstrap already done; the next run, or the unseal CronJob, unseals the rest from the stored shares.
- **Rollback:** set `openbao.init.unsealCronJob.enabled=false` to return to unsealing on `helm upgrade` only.

#### NetworkPolicies for Dex and OpenBao are on by default (action required)

- **Who is affected:** installs with the bundled OpenBao or Dex, on a CNI plugin that enforces NetworkPolicy. On a CNI that does not, nothing changes.
- **What changed:** the chart now creates an ingress-only NetworkPolicy for OpenBao and one for Dex, even with `networkPolicy.enabled=false`. OpenBao accepts connections only from its own servers, the chart's init, config and unseal pods, the `helm test` pod, External Secrets Operator controllers and any pod in the release namespace without an `app.kubernetes.io/name` label. When OpenBao is exposed through an Ingress or a Gateway route, port 8200 is open to any source until you set `networkPolicy.openbao.ingressFrom`. Dex accepts only its HTTP port 5556. See [Security Hardening → Network Policies]({{< ref "../security-hardening/#network-policies" >}}).
- **What breaks:** any other client of OpenBao (Reloader, Prometheus, an ESO whose pods do not carry the `app.kubernetes.io/name: external-secrets` label) and any scrape of Dex's metrics port 5558.
- **Fix:** add the client under `networkPolicy.openbao.extraIngress` or `networkPolicy.dex.extraIngress` before you upgrade. To roll back, set `networkPolicy.openbao.enabled=false` and `networkPolicy.dex.enabled=false`.
- **Also:** with `networkPolicy.enabled=true`, the dashboard policy now allows egress to the in-cluster Dex. Before, an enforcing CNI blocked it and sign-in failed.

#### Dex runs as a non-root user; more default resource requests and a proxy liveness probe

- **Dex:** the Dex pod runs as user and group `1001` with `runAsNonRoot`, the `RuntimeDefault` seccomp profile, no privilege escalation and all capabilities dropped. UID `1001` is the user of the upstream Dex image. **If you mirror Dex under another user, set `dex.podSecurityContext.runAsUser` and `runAsGroup` to match,** or the pod does not start. Dex also requests `10m` CPU and `64Mi` memory with a `256Mi` memory limit (no CPU limit). Override them under `dex.resources`.
- **Reloader** requests `10m` CPU and `32Mi` memory, with no limits (`reloader.resources`).
- **Dashboard and proxy:** new `dashboard.resources` and `proxy.resources`. Empty, the shared `resources` still applies; a value replaces it instead of merging with it.
- **Proxy liveness probe:** the proxy now restarts when `/healthz` stops answering (`proxy.livenessProbe`; set it to `{}` to turn it off). `/healthz` does not depend on Dex or the Kubernetes API, so an outage of either does not restart the proxy.
- **CRD install hook:** the pre-install Job now has a 600 second deadline (`activeDeadlineSeconds`), requests `10m` CPU and `64Mi` memory (`crds.resources`), and a failed run stays for 24 hours so you can read its log.

#### Narrower chart permissions for federation and the SG Agent

- **Federation:** the `<fullname>-federation` Role, which lets the broker read Secrets in the release namespace, is created only for the interim Kubernetes-Secret resolver. With `federation.eso.enabled=true` the broker never reads Secrets there, so the Role and its RoleBinding are no longer rendered.
- **SG Agent leader election:** with `sgAgent.leaderElect=true` the agent no longer holds Lease permissions in every namespace. It can create Leases and read and update only its own Lease (`sg-agent-leader.secureguard.io`) in the release namespace. No action is needed.
- **SG Agent on the management cluster:** the agent's RBAC still allows role bindings, Deployments and ServiceAccounts in every namespace, but two admission policies now limit what it can do. `sgAgent.bindingPolicy.enabled` lets it bind only the three managed ClusterRoles to the `external-secrets` and `reloader-*` ServiceAccounts, and `sgAgent.writePolicy.enabled` lets it write only Deployments and ServiceAccounts labelled `app.kubernetes.io/managed-by=sg-agent`. See [The SG Agent's admission policies](#the-sg-agents-admission-policies-action-required).
- **Federation broker:** with the interim Kubernetes-Secret resolver, it can still read every Secret in the release namespace.

#### SESSION_SECRET must be at least 32 bytes (action required)

- **Who is affected:** anyone who sets `auth.sessionSecret` by hand, or sets `SESSION_SECRET` on the proxy directly, to a value shorter than 32 bytes, and anyone with `auth.existingSecret` whose session-secret key (`auth.existingSecretKeys.sessionSecret`, default `session-secret`) holds a shorter value. Chart-generated secrets are already 32 bytes.
- **What changed:** the proxy refuses to start with a shorter `SESSION_SECRET`, and the chart refuses a hand-set `auth.sessionSecret` that short. The chart does not check a value in `auth.existingSecret`; the proxy pod then fails to start.
- **Fix:** set a longer value before you upgrade, for example `openssl rand -hex 32`. Changing it signs every user out.
- **Also:** proxy `502` responses no longer include the upstream error text, the proxy logs a warning at startup when session cookies are not `Secure`, and a login whose session cannot be saved now fails with an error instead of returning to the login page.

#### Proxy metrics move to a separate, opt-in port (action required)

- **Who is affected:** anyone who scrapes the proxy's `/metrics`, or uses the chart's `ServiceMonitor` or `PodMonitor`.
- **What changed:** `metrics.enabled` now defaults to `false` (it was `true`). The proxy serves `/metrics` only when it is on, and then on a separate port, `9090` (container port `metrics`), no longer on its API port. The `ServiceMonitor` and `PodMonitor` are rendered only with `metrics.enabled=true`, so an existing one disappears on upgrade.
- **Fix:** set `metrics.enabled=true` and point your scrape configuration at port `9090`. See [Advanced Configuration → Monitoring]({{< ref "../advanced-configuration/#monitoring" >}}).

#### The SG Agent deploys ESO only from allowed image repositories (action required)

- **Who is affected:** anyone whose `ESODeployment` sets `spec.image.repository` to a mirror, and anyone with `ha.replicas` outside 1 to 10.
- **Fix:** add each mirror to `sgAgent.allowedESOImageRepositories` (exact match, repository only, no tag or digest) **before** you upgrade. See [Advanced Configuration → Allowed ESO Image Repositories]({{< ref "../advanced-configuration/#allowed-eso-image-repositories" >}}).
- **Otherwise:** the agent stops reconciling that `ESODeployment` and reports `Reconciled=False` with reason `InvalidSpec`; an ESO that already runs keeps its current image. `ha.replicas` outside 1 to 10 is refused the same way.
- **Kubernetes 1.30 to 1.32:** the agent cannot write that status for an `ESODeployment` that also breaks the validation rules the CRD now has (`ha.replicas` 1 to 10, valid `targetNamespaces`), so the refusal then shows only in the agent log. Fix such objects before you upgrade.

#### Federation: `secretStoreRef.namespace` is required (action required)

- **Who is affected:** `FederationServer` resources whose `exposedStores[].secretStoreRef` has no `namespace`, for `SecretStore` and `ClusterSecretStore` alike.
- **What changed:** the broker no longer uses the `default` namespace. A store without a namespace is not served (requests get `404`) and the `FederationServer` reports `Degraded`.
- **Fix:** set `secretStoreRef.namespace` on every exposed store before you upgrade.

#### `values-production.yaml` is removed

- **Who is affected:** anyone running `helm install` or `helm upgrade` with `-f values-production.yaml` from the chart. The file was never tested in CI and did not turn off any development default, so it is gone; the chart ships only `values.yaml`.
- **Fix:** use your own values file. The [production install example]({{< ref "../installation/#production-install-example" >}}) shows a complete one.

#### Kubernetes 1.30 or newer is required (action required)

- **Who is affected:** releases on a management cluster older than Kubernetes 1.30. The 0.9 chart set no minimum.
- **What changed:** the chart declares `kubeVersion: >=1.30.0-0`, and Helm refuses to install or upgrade it on an older cluster. The SG Agent's admission policies use `ValidatingAdmissionPolicy`, which needs 1.30.
- **Fix:** upgrade the cluster to Kubernetes 1.30 or newer first.

#### The SG Agent's admission policies (action required)

- **Who is affected:** releases with the SG Agent whose ESO or Reloader Deployments were created by an older agent without the `app.kubernetes.io/managed-by=sg-agent` label.
- **What changed:** two admission policies, `sgAgent.bindingPolicy.enabled` and `sgAgent.writePolicy.enabled` (both on by default), limit the agent's role bindings and its Deployment and ServiceAccount writes on the management cluster. The agent cannot update an unlabelled Deployment, so the ESODeployment that owns it stops reconciling.
- **Fix:** follow [Security Hardening → Limits on the SG Agent's Deployments and ServiceAccounts]({{< ref "../security-hardening/#limits-on-the-sg-agents-deployments-and-serviceaccounts" >}}) before you upgrade.

#### Clusters added With Agent need the setup commands again (action required)

- **Who is affected:** clusters registered with an SG Agent before 0.10.0.
- **What changed:** the agent now deploys ESO with the full set of permissions ESO needs, including a separate leader-election role. The agent can only create roles whose permissions it holds, so the identity the setup commands create on the target cluster grew to match.
- **Fix:** run the setup commands from the **Add Cluster** wizard again on each such cluster (see [User Guide → Adding Clusters]({{< ref "../user-guide/#adding-clusters" >}})). Until then, the agent's role writes on that cluster fail with `Forbidden`.

#### `createRoleBindings: false` removes the agent's earlier bindings

- **Who is affected:** ESODeployments with `rbac.createRoleBindings: false`.
- **What changed:** on its next successful reconcile, the agent removes the bindings it created earlier for that ESODeployment. Bindings you created yourself are kept. See [Advanced Configuration → Managing ESO RoleBindings Yourself]({{< ref "../advanced-configuration/#managing-eso-rolebindings-yourself" >}}).

#### Other chart changes (action required)

- **Ingress hosts are required:** with `dexIngress.enabled` or `openbaoIngress.enabled`, the render fails unless `dexIngress.host` or `openbaoIngress.host` is set. An empty host would match every hostname.
- **`openbaoConfig.image` is removed:** the render fails while it is set. The OpenBao config Jobs use the server image now, so move any override to `openbao.server.image`.
- **The ClusterIssuer no longer defaults to `nginx`:** `certManager.clusterIssuer.ingressClassName` is now empty by default, and the HTTP-01 solver falls back to `ingress.className`, also empty by default, so the cluster's default ingress class is used. Set one of them if you relied on `nginx`.
- **Reloader namespace access:** the chart now creates the `<release>-reloader-namespaces` ClusterRole and ClusterRoleBinding. If you created them by hand as a workaround, Helm refuses the upgrade; delete yours first.

#### Sessions expire after 8 hours; Dex client id

- **Sessions:** the proxy now rejects session cookies signed more than 8 hours ago (they previously stayed valid for 30 days on the server side). Users signed in for longer sign in again after the upgrade. The age does not slide, and signing out still cannot revoke a copied cookie inside the 8 hours, see [Security Hardening → Session Security]({{< ref "../security-hardening/#session-security" >}}).
- **Dex client id:** the chart now adds the redirect URIs and the client secret to the Dex static client whose `id` equals `auth.oidc.clientId` (default `secureguard`), not only to a client literally named `secureguard`. Default installs render as before; if you set a different `auth.oidc.clientId`, make sure a static client with that id exists.

### 0.10.0 — sign-out, Dex restart, service accounts and PodDisruptionBudget (action required)

- **Sign-out is a `POST` (action required).** `GET /api/auth/logout` now answers
  `405`. Sign-out is `POST /api/auth/logout` with the session's CSRF token in
  `X-CSRF-Token`, so another site can no longer sign users out. The dashboard is
  updated; anything else that called the `GET` must switch to the `POST` (see
  [API Reference → Authentication Endpoints]({{< ref "../api-reference/#authentication-endpoints" >}})).
- **Optional session cookie encryption.** `auth.sessionEncryptionKey`
  (`SESSION_ENCRYPTION_KEY`, exactly 32 bytes) also encrypts the session cookie.
  It is off by default. Setting, changing or removing it signs everyone out when
  the proxy restarts; with more than one replica, restart all replicas together,
  or users can be signed out more than once during the rollout.
- **`serviceAccount.create=false` applies to the proxy only (action required).**
  Before, `false` also removed the SG Agent and federation broker accounts and
  their RBAC, while their pods still ran as the given account. Now both always
  run as the chart's own ServiceAccounts, with their ClusterRoles and bindings:
  the user who runs `helm upgrade` must be allowed to create ClusterRoles and
  ClusterRoleBindings when the SG Agent or the broker is enabled, and
  `serviceAccount.annotations` (for example a cloud IAM role) do not reach the
  broker's account (see [Installation → RBAC]({{< ref "../installation/#rbac" >}})).
- **A Dex that does not become ready fails the upgrade.** After every
  `helm upgrade` the chart restarts Dex and waits up to 180 seconds for it. An
  upgrade used to pass when Dex never became ready; now it fails. The restart no
  longer runs on a first install.
- **PodDisruptionBudget default.** With `podDisruptionBudget.enabled` and no field
  set, the PDB is now `maxUnavailable: 1` (was `minAvailable: 1`, which blocked
  node drains with one replica). Setting both fields fails the render. With
  `--reuse-values`, Helm keeps the old default `minAvailable: 1`; to use
  `maxUnavailable` instead, also set `podDisruptionBudget.minAvailable=null`.
- **Pull Secret copy after a failed install.** With `imagePullSecret.create=true`,
  the chart gives the CRD install hook a short-lived copy of the pull Secret,
  named after it with `-hook` at the end, and deletes it once the hooks succeed.
  After a failed install or upgrade, delete that copy if it is still there:
  Helm 3.19 and later remove it when the CRD install Job fails, older versions
  do not, and `helm uninstall` never does.

### 0.9.0 — Federation becomes Enterprise-only, agent identity changes

- **Federation is Enterprise-only.** The federation UI and the federation API are
  served only by the Enterprise proxy. Community installs that previously used
  federation resources lose access to those views/endpoints — set
  `edition=enterprise` (or higher) before upgrading if you rely on them.
- **SG Agent identity on remote clusters.** The agent now authenticates against
  remote clusters with its own dedicated identity instead of reusing the proxy's.
  After the upgrade, verify registered clusters stay `connected`; re-register any
  cluster whose remote ServiceAccount was provisioned by very old versions.
- **Secrets can be sourced from existing Secrets.** Every chart-managed secret
  (OIDC client secret, session secret, Dex admin hash, …) can now reference
  pre-created Secrets (`auth.existingSecret`, `dex.staticAdmin.existingSecret`,
  and related keys) instead of being set in values. No action required; opt in to
  move secret material out of your values files.

### 0.3.0 — OpenBao Raft HA + self-initialization (breaking)

The bundled OpenBao default changed from a single-node `file` backend to a **3-node integrated-Raft HA cluster** that is **automatically initialized and unsealed** by a post-install/upgrade hook Job.

- **New installs** need no action — OpenBao initializes, unseals, and stores its Shamir key shares in the `<fullname>-openbao-keys` Secret automatically. **Back up that Secret.**
- **To keep the previous single-node behavior**, pin it explicitly before upgrading:
  ```yaml
  openbao:
    server:
      standalone:
        enabled: true
      ha:
        enabled: false
  ```
- **For restart-resilient production**, prefer KMS auto-unseal (`openbao.init.enabled=false` + a `seal` stanza) — no key shares are stored in a Secret. See [Installation → OpenBao Self-Initialization & Unsealing]({{< ref "../installation/#openbao-self-initialization--unsealing" >}}).
- The root token is **revoked** after bootstrap and never persisted; use `bao operator generate-root` with the stored unseal keys for break-glass admin.
