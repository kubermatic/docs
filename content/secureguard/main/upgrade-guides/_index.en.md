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

1. **Review the Release Notes** published with each chart release on the [Kubermatic Quay.io registry](https://quay.io/repository/kubermatic/helm-charts) and in the SecureGuard changelog for any breaking changes or manual migration steps.
2. **Take an OpenBao snapshot** (see below) — this is mandatory, not optional.
3. **Execute the Upgrade**, passing your custom `values-production.yaml` file to preserve your HA, ingress, and IDP configurations.
   ```bash
   helm upgrade secureguard oci://quay.io/kubermatic/helm-charts/secureguard \
     -f values-production.yaml \
     --namespace secureguard-system
   ```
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
**Also back up the unseal-keys Secret.** With the default self-initialization, the Shamir unseal key shares live in the `<release>-openbao-keys` Secret. A Raft snapshot is useless without the keys to unseal a restored cluster, so back up both together:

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

When Helm updates the OpenBao StatefulSet image version, Kubernetes will perform a rolling restart of the OpenBao pods.

*   **HA Clusters (Raft)**: The rolling restart must be monitored carefully. When a pod restarts, it will trigger leader election. Ensure that the cluster remains quorate during the roll.
*   **Shamir self-init (default)**: A restarted pod comes back **sealed**. The self-initialization hook Job re-runs on every `helm upgrade` and re-unseals every node automatically, so a normal upgrade recovers on its own. Between upgrades, a crashed or rescheduled pod stays sealed until the next upgrade — enable `openbao.init.unsealCronJob.enabled=true` for automatic periodic re-unseal, or switch to KMS auto-unseal for full restart resilience.
*   **KMS Auto-Unseal**: If you have configured KMS auto-unseal (`openbao.init.enabled=false` + a `seal` stanza), the pods will automatically unseal and rejoin the cluster upon starting — no operator intervention needed.
*   **Fully manual unseal**: If you run without self-init or KMS, you must manually execute the `bao operator unseal` commands on each newly started pod *before* the StatefulSet controller proceeds to the next one.

### Upgrading the External Secrets Operator (ESO) CRDs

Helm does not automatically upgrade Custom Resource Definitions (CRDs) during a `helm upgrade` command to prevent accidental deletion of stored data.

If a new version of SecureGuard bumps the ESO version and introduces new CRD fields, you must manually apply the updated CRDs before upgrading the Helm chart.

1. Download the new CRD manifests corresponding to the ESO version packaged in the new chart.
2. Apply them directly:
   ```bash
   kubectl apply -f https://raw.githubusercontent.com/external-secrets/external-secrets/v<NEW_VERSION>/deploy/crds/bundle.yaml
   ```
3. Make the new release selectable in the dashboard. With the starter catalog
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

The SG Agent Controller (`agent/`) is a Go controller-runtime binary deployed as a Kubernetes Deployment. It follows the same rolling update pattern as the proxy — Helm will perform a standard rolling rollout of the new ReplicaSet. No special migration steps are required; the controller is stateless and will automatically resume reconciliation of SGAgent and ESODeployment resources after restart.

## Version-Specific Notes

Always check the release notes of the exact chart version you are moving to.

### Releases after 0.9.0 — sign-out, Dex restart, service accounts and PodDisruptionBudget (action required)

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

- **New installs** need no action — OpenBao initializes, unseals, and stores its Shamir key shares in the `<release>-openbao-keys` Secret automatically. **Back up that Secret.**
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
