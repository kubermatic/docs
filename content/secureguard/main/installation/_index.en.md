+++
title = "Installation & Deployment"
date = 2026-06-13T09:00:00+02:00
weight = 3
description = "Deploy Kubermatic SecureGuard across managed, bring-your-own-provider, and bring-your-own-ESO modes, with a complete production install example and hardening guidance."
+++

Kubermatic SecureGuard is designed to be highly flexible, offering several deployment modes depending on your existing infrastructure and production requirements.

SecureGuard ships with **OpenBao** (Vault-compatible secret engine), **Dex** (OIDC provider), **ESO**, and **Reloader** (event-driven rotation — trigger Deployment rollouts or ESO reconciles from Secret/ConfigMap changes, cloud events, or webhooks) as optional Helm sub-charts. Each component can be toggled independently via the Helm values file (`openbao.enabled`, `dex.enabled`, `eso.enabled`, `reloader.enabled`).

{{% notice note %}}
**OpenBao is optional and is not installed by default.** `openbao.enabled` defaults to `false`; set `openbao.enabled=true` to install the bundled OpenBao. It is a supported option for teams without a vault, but SecureGuard is **provider-agnostic** — it manages ESO, and ESO supports many backends (AWS Secrets Manager, GCP Secret Manager, Azure Key Vault, HashiCorp Vault, and others). If you already have a secrets backend, leave OpenBao off and point your `SecretStore`s at your provider. Dex is similarly optional if you already run an OIDC provider.
{{% /notice %}}

{{% notice warning %}}
**Two settings are required for every install.** The chart fails the install unless you set an OIDC client secret (`auth.oidc.clientSecret`, or `auth.existingSecret`), and unless Dex has a way to sign users in (a connector, or the demo-only static admin). The [production install example](#production-install-example) sets both. Every shorter `helm install` command on this page leaves them out for brevity and needs them added.
{{% /notice %}}

## Prerequisites

{{% notice note %}}
SecureGuard's images are served from a **private** Quay repository, and access is
by invitation. Please [contact sales](mailto:sales@kubermatic.com) to receive your
registry credentials before you start.
{{% /notice %}}

A local `kubectl` and `helm` (3.15 or later) CLI and a Kubernetes cluster
(1.30 or later, required) are the minimum. For any non-local install you also need the
platform pieces below — a bare cluster is **not** enough to reach a working,
TLS-terminated login.

### Cluster & tooling
- Kubernetes 1.30 or later (required: the chart's `kubeVersion` refuses older clusters) with **at least 3 worker nodes of 2 vCPU / 4 GiB each**. If you enable the bundled OpenBao, its default 3-node Raft cluster uses pod anti-affinity, and the ACME HTTP solver needs headroom. For a single-node evaluation use the dev mode below.
- `kubectl` and `helm` 3.15 or later installed and pointed at the cluster. Older Helm 3 releases render `helm template` for Kubernetes 1.29 and fail the `kubeVersion` check unless you pass `--kube-version`.
- **A registry pull secret** — create a docker-registry Secret from the
  credentials above, then reference it in your values. The chart wires no pull
  secret by default, so both steps are needed; miss either one and the pods stay
  in `ImagePullBackOff` with `401 Unauthorized` in `kubectl describe pod`.
  ```bash
  kubectl create namespace secureguard-system
  kubectl create secret docker-registry secureguard-pull \
    --namespace secureguard-system \
    --docker-server=quay.io \
    --docker-username='<robot-user>' \
    --docker-password='<robot-token>'
  ```
  ```yaml
  # values.yaml — reaches the first-party pods (and, via global, OpenBao + ESO)
  imagePullSecrets:
    - name: secureguard-pull
  global:
    imagePullSecrets:
      - name: secureguard-pull
  ```
  See the pull-secret keys in the chart's `values.yaml`
  (`imagePullSecrets`, `global.imagePullSecrets`, and per–sub-chart
  `dex.imagePullSecrets` / `reloader.imagePullSecrets`) for mirrored/air-gapped
  registries.

### Ingress, DNS & TLS (non-local installs)
- **An ingress controller and an `IngressClass`** (e.g. ingress-nginx). Set
  `ingress.className` to a class that exists in the cluster — the chart does not
  install a controller for you.
- **cert-manager plus a `ClusterIssuer`** (or a pre-created TLS Secret). The
  ingress examples below reference `cert-manager.io/cluster-issuer`; that issuer
  must already exist, or certificates never get issued and the browser sees TLS
  errors.
- **Wildcard DNS** for your SecureGuard host(s), pointed at the ingress
  controller's load-balancer address. Dex is served at `/dex` on the dashboard
  host and OpenBao on its own hostname, so a wildcard (e.g.
  `*.secureguard.example.com`) is the simplest fit. See
  [Install Order (DNS & TLS)](#install-order-dns--tls) for the exact sequence.

### Storage (stateful, non-dev installs)
- **A default `StorageClass`** (or an explicit `openbao.server.dataStorage.storageClass`),
  if you enable the bundled OpenBao. Production OpenBao runs as a Raft HA cluster
  and each replica needs a PersistentVolume; without a usable StorageClass the
  OpenBao pods stay `Pending`.
- **Size the volume up front.** Some StorageClasses (notably AWS EBS `gp2`/`gp3`
  with the default provisioner settings) do **not** support online volume
  expansion, so a PVC created too small cannot be grown in place later — pick a
  headroom-generous `openbao.server.dataStorage.size` at install time, or use a
  StorageClass with `allowVolumeExpansion: true`.

## What the Chart Deploys (and Wires Up)

Beyond installing the components, the chart performs several pieces of automation worth knowing about:

| Component / behaviour | Value | Default |
|---|---|---|
| Dashboard UI + backend proxy | (always deployed) | — |
| Dex OIDC provider | `dex.enabled` | `true` |
| Dex static admin user (demo only) | `dex.staticAdmin.enabled` | **`false`** |
| OpenBao | `openbao.enabled` | **`false`** |
| External Secrets Operator | `eso.enabled` | `true` |
| Reloader (event-driven rotation) | `reloader.enabled` | `false` |
| **SG Agent Controller** (multi-cluster ESO lifecycle, heartbeats) | `sgAgent.enabled` | **`false`** |
| **Federation broker** (cross-cluster secret serving) | `federation.enabled` | **`false`** |

{{% notice note %}}
The **SG Agent** and **Federation** are opt-in. Without `sgAgent.enabled=true` there are no ESODeployment reconciliation, heartbeats, or ESO auto-discovery — the related dashboard pages stay empty. See [Multi-Cluster Deployments]({{< ref "../advanced-configuration/#multi-cluster-deployments" >}}) and the [Federation guide]({{< ref "../federation/" >}}).

Running more than one SG Agent replica (`sgAgent.replicaCount` above `1`) requires `sgAgent.leaderElect=true`; the install fails otherwise.
{{% /notice %}}

**Automatic wiring** (each can be disabled):

- **Session secret** — `auth.sessionSecret` is auto-generated on first install and kept stable across upgrades if left empty. Set it explicitly when running multiple releases that must share sessions.
- **OIDC client secret** — **not** generated and has no default: you must set `auth.oidc.clientSecret` (or reference your own Secret with `auth.existingSecret`), otherwise the render fails with `auth.oidc.clientSecret is required (or set auth.existingSecret)`. The chart passes the same value to the Dex static client named by `auth.oidc.clientId`.
- **OpenBao self-initialization** (only when `openbao.enabled=true`; `openbao.init.enabled`, default `true`) — an ordered post-install/upgrade hook Job (weight 0) runs `operator init`, unseals the first Raft node, enables the Kubernetes auth method and creates a chart admin role, **revokes the root token** (it is never persisted), and then unseals the other nodes. The Shamir unseal key shares are stored in the `<fullname>-openbao-keys` Secret (`<fullname>` is `<release>-secureguard`, or just `<release>` if the release name already contains `secureguard`). See [Self-Initialization](#openbao-self-initialization--unsealing).
- **Kubernetes auth and KV v2** (`openbao.kubernetesAuth.enabled`, default `true`) — a post-install Job (weight 5) enables the Kubernetes auth method and the KV v2 engine at `secret/`. Under self-init it authenticates via the chart admin role (no root token exists). The chart writes **no** policy or role for ESO: you create those for your own `SecretStore`.
- **Dex → OpenBao login** (`openbao.oidc.enabled`, default `true`) — the same Job configures OpenBao's OIDC auth method so users can sign in to the OpenBao UI with the same Dex identity. Sign-in uses its own Dex client, `openbao.oidc.clientId` (default `openbao`), with its own generated secret, separate from the dashboard's client. The OpenBao CLI callback `http://localhost:8250/oidc/callback` is not allowed unless you list it in `openbao.oidc.allowedRedirectURIs`. OpenBao rejects an OIDC role without a redirect URI, so the chart fails the render when there is none: set `openbaoIngress.host`, serve OpenBao through the chart's Gateway with `gateway.hostnames.openbao` (when the chart creates an HTTPS Gateway and `routes.openbao.enabled` is true), or set `openbao.oidc.allowedRedirectURIs`, or set `openbao.oidc.enabled=false`. The OIDC role (`openbao.oidc.defaultRole`, default `secureguard`) grants only OpenBao's built-in `default` policy, so a user who signs in this way can read no secrets until you grant access — see [OpenBao User Guide → Granting users access]({{< ref "../openbao-basics/#granting-users-access" >}}).
- **No default ClusterSecretStore** — the chart does not create an `openbao-backend` store. ESO and OpenBao are independent: create your own `SecretStore` or `ClusterSecretStore` and your own OpenBao role for the ESO ServiceAccount. SecureGuard only lists stores and needs none of its own.
- **Projected SA tokens** — `serviceAccount.tokenExpirationSeconds` (default `3600`) controls the lifetime of the proxy/agent tokens; the kubelet rotates them automatically.
- **Starter ESO version catalog** (`esoCatalog.enabled`, default `true`; Enterprise and Enterprise Advanced editions, takes effect only with `sgAgent.enabled=true`) — a post-install/post-upgrade hook Job applies a starter set of `ESOVersion` resources so the ESODeployment version picker is populated right after install. If this Job fails, the install or upgrade fails. See [ESO Version Catalog]({{< ref "../advanced-configuration/#eso-version-catalog-esoversion-crd" >}}).

---

## Editions

The chart's central switch is the `edition` value — it gates features and selects
the images:

| Edition | Value | Images |
|---|---|---|
| Community (default) | `community` | `secureguard`, `secureguard-proxy` |
| Enterprise | `enterprise` | `secureguard-ee`, `secureguard-proxy-ee` (the chart appends `-ee` automatically) |
| Enterprise Advanced | `enterprise-advanced` | as Enterprise, plus advanced capabilities |

```bash
helm install secureguard oci://quay.io/kubermatic/helm-charts/secureguard \
  --namespace secureguard-system --create-namespace \
  --set edition=enterprise
```

Enterprise-only functionality includes multi-cluster management with SG Agents
(`sgAgent.enabled`), the SGAgent list/federation APIs on the proxy, and
[Federation]({{< ref "../federation/" >}}). Installing without `edition` yields a
Community deployment even with Enterprise registry credentials.

Related: `proxy.managementClusterID` pins which registered cluster is treated as
the management cluster. Leave it unset and the proxy derives it from the
cluster-kubeconfig Secrets in name order — set it explicitly as soon as you
register more than one cluster:

```bash
--set proxy.managementClusterID=<management-cluster-id>
```

## Production Install Example

This is a complete, Ingress-and-TLS production install: two dashboard replicas, a GitHub login through Dex, the bundled 3-node Raft OpenBao, NetworkPolicies and PodDisruptionBudgets. It replaces the `values-production.yaml` file that earlier chart versions shipped (the chart now ships only `values.yaml`). Replace every `example.com` host, the e-mail address and the GitHub organization with your own.

**Before you install**, you need the [prerequisites](#prerequisites): the registry pull secret, an ingress controller with the `nginx` class, cert-manager, and a default StorageClass. The values below ask the chart to create the cert-manager `ClusterIssuer` (`certManager.clusterIssuer.create`), which requires cert-manager to be installed already. Also:

1. Create a GitHub OAuth app whose callback URL is `https://secureguard.example.com/dex/callback`, and store its credentials in a Secret in the release namespace. Dex reads them from the environment (`dex.envVars` below), so they never appear in your values file:
   ```bash
   kubectl create secret generic dex-github \
     --namespace secureguard-system \
     --from-literal=client-id='<github-client-id>' \
     --from-literal=client-secret='<github-client-secret>'
   ```
2. Generate an OIDC client secret and keep it in your secrets manager. The chart has no default for it:
   ```bash
   openssl rand -hex 32
   ```

Save the following as `values-secureguard.yaml`:

```yaml
imagePullSecrets:
  - name: secureguard-pull
global:
  imagePullSecrets:
    - name: secureguard-pull

replicaCount: 2

certManager:
  clusterIssuer:
    create: true
    name: letsencrypt-prod
    email: platform-team@example.com
    server: https://acme-v02.api.letsencrypt.org/directory
    ingressClassName: nginx

ingress:
  enabled: true
  className: nginx
  annotations:
    cert-manager.io/cluster-issuer: letsencrypt-prod
  hosts:
    - host: secureguard.example.com
      paths:
        - path: /
          pathType: Prefix
  tls:
    - secretName: secureguard-tls
      hosts:
        - secureguard.example.com

dexIngress:
  enabled: true
  className: nginx
  host: secureguard.example.com
  tls:
    - secretName: secureguard-tls
      hosts:
        - secureguard.example.com

podDisruptionBudget:
  enabled: true
  minAvailable: 1

networkPolicy:
  enabled: true

auth:
  oidc:
    redirectUri: https://secureguard.example.com/api/auth/callback

dex:
  config:
    issuer: https://secureguard.example.com/dex
    staticClients:
      - id: secureguard
        name: SecureGuard
        redirectURIs:
          - https://secureguard.example.com/api/auth/callback
    connectors:
      - type: github
        id: github
        name: GitHub
        config:
          clientID: $GITHUB_CLIENT_ID
          clientSecret: $GITHUB_CLIENT_SECRET
          redirectURI: https://secureguard.example.com/dex/callback
          orgs:
            - name: your-github-org
  envVars:
    - name: GITHUB_CLIENT_ID
      valueFrom:
        secretKeyRef:
          name: dex-github
          key: client-id
    - name: GITHUB_CLIENT_SECRET
      valueFrom:
        secretKeyRef:
          name: dex-github
          key: client-secret
  resources:
    requests:
      cpu: 50m
      memory: 64Mi
    limits:
      cpu: 200m
      memory: 128Mi

openbao:
  enabled: true
  oidc:
    enabled: false   # no OpenBao UI here; see the table below
  server:
    ha:
      enabled: true
      replicas: 3
      raft:
        enabled: true
    dataStorage:
      enabled: true
      size: 20Gi
    auditStorage:
      enabled: true
      size: 20Gi
    resources:
      requests:
        cpu: 250m
        memory: 256Mi
      limits:
        cpu: "1"
        memory: 512Mi
  init:
    enabled: true
```

Install with the client secret passed on the command line, and pin the chart version:

```bash
helm install secureguard oci://quay.io/kubermatic/helm-charts/secureguard \
  --namespace secureguard-system \
  --version <chart-version> \
  -f values-secureguard.yaml \
  --set auth.oidc.clientSecret='<oidc-client-secret>'
```

Pass the same client secret on every later `helm upgrade`. To keep it out of Helm's release history instead, store it (and the session secret) in your own Secret and set `auth.existingSecret`: the Secret needs the keys `session-secret` and `oidc-client-secret` (names configurable with `auth.existingSecretKeys`), and because Dex then has no secret in its config, add a `SECUREGUARD_OIDC_CLIENT_SECRET` entry to `dex.envVars` that reads the same Secret and key. If that entry is missing, the chart fails the render and prints the snippet to add.

What this example sets, and why:

| Values | Effect |
|---|---|
| `dex.config.connectors` | The Dex login method. Without a connector (or the demo-only static admin) the install fails, see [Security Hardening]({{< ref "../security-hardening/#static-admin-user-demo-only" >}}). |
| `dex.config.staticClients[].id: secureguard` | Must equal `auth.oidc.clientId` (default `secureguard`). The chart adds the redirect URIs and the client secret to the static client whose `id` matches `auth.oidc.clientId`. With a different `clientId`, name your static client the same. If no static client matches, nothing is added and the chart raises no error, so login fails with an unregistered redirect URI. |
| `auth.oidc.redirectUri`, `dex.config.issuer` | Public HTTPS URLs on your host. The issuer must be reachable from the browser and from inside the cluster. |
| `openbao.enabled: true` | Installs the bundled OpenBao (off by default), as a 3-node Raft cluster that the chart initializes and unseals. |
| `openbao.oidc.enabled: false` | Skips OpenBao sign-in through Dex, because this example does not expose the OpenBao UI. To sign in to OpenBao with Dex, enable `openbaoIngress` with a `host` instead, or list a URI in `openbao.oidc.allowedRedirectURIs`; with Dex on and neither, the render fails. |
| `networkPolicy.enabled`, `podDisruptionBudget.enabled` | Restrict traffic and keep one replica available during node drains. |

The OpenBao UI is not exposed by this example (`openbaoIngress` is off). After the install:

1. Wait for the certificate (`kubectl get certificate -n secureguard-system`) and DNS, as described in [Install Order (DNS & TLS)](#install-order-dns--tls).
2. **Back up the `<fullname>-openbao-keys` Secret** as described under [OpenBao Self-Initialization & Unsealing](#openbao-self-initialization--unsealing).
3. Bind RBAC for your users: a user with no binding signs in and gets `403` everywhere, see [User Authorization]({{< ref "../advanced-configuration/#user-authorization-rbac-via-impersonation" >}}).
4. Create your own `SecretStore` or `ClusterSecretStore` and, for the bundled OpenBao, your own OpenBao policy and Kubernetes-auth role for the ESO ServiceAccount. The chart creates none of these.
5. Run `helm test secureguard --namespace secureguard-system`.

---

## Deployment Modes

SecureGuard's Helm chart bundles all necessary Custom Resource Definitions (CRDs) and sub-chart dependencies (OpenBao, Dex, ESO, Reloader).

### 1. Managed (Default)
In this mode, the chart installs Dex and ESO, and the bundled OpenBao when you set `openbao.enabled=true`. This is recommended for clusters that do not already have an established secret manager. The example below is a **demo** install: it uses the static Dex admin, which is for demos and local development only. For a production install use the [production example](#production-install-example).

```bash
helm install secureguard oci://quay.io/kubermatic/helm-charts/secureguard \
  --namespace secureguard-system \
  --create-namespace \
  --set openbao.enabled=true \
  --set openbao.oidc.enabled=false \
  --set dex.staticAdmin.enabled=true \
  --set auth.oidc.clientSecret="$(openssl rand -hex 32)"
```

With OpenBao and Dex on, the chart needs a redirect URI for OpenBao's OIDC role: set `openbaoIngress.host`, or `gateway.hostnames.openbao` on a chart-created HTTPS Gateway with `routes.openbao.enabled` (the UI callback is derived from either), or list a URI in `openbao.oidc.allowedRedirectURIs`. This command sets `openbao.oidc.enabled=false` instead, because no OpenBao UI is exposed. With none of the three, the render fails and names them.

Omitting `--version` installs the latest published chart. Pin it explicitly for
production and repeatable installs — add `--version <chart-version>` and see the
[Upgrade Guides]({{< ref "../upgrade-guides/" >}}) before moving between versions.

- **Dex** provides OIDC authentication. It needs a login method (`dex.config.connectors`, or `dex.staticAdmin.enabled=true` for a demo); otherwise the install fails.
- **OpenBao** (with `openbao.enabled=true`) provides a Vault-compatible secret backend. It deploys as a **3-node integrated-Raft HA cluster that is automatically initialized and unsealed** — no manual `operator init`/unseal step is required (see [Self-Initialization](#openbao-self-initialization--unsealing)).
- **ESO** manages external secrets. The chart does not connect it to OpenBao: create your own `SecretStore` and your own OpenBao Kubernetes-auth role and policy for the ESO ServiceAccount.
- **OpenBao UI** (when OpenBao is enabled) is not exposed by default: the OpenBao UI Service is `ClusterIP` (`openbao.ui.serviceType`). Reach it through `openbaoIngress`, a Gateway route (`routes.openbao.enabled`), or a NodePort (`openbao.ui.serviceType=NodePort`).

### 2. Bring Your Own Provider (External Vault, AWS, GCP, Azure, …)

You don't have to use the bundled OpenBao. SecureGuard manages ESO, and ESO can
talk to any of its [supported providers](https://external-secrets.io/latest/introduction/stability-support/).
Leave the bundled OpenBao off (the default) and point your `SecretStore`/`ClusterSecretStore`
resources at your own backend.

**Example — an existing HashiCorp Vault or OpenBao cluster:**

```bash
helm install secureguard oci://quay.io/kubermatic/helm-charts/secureguard \
  --namespace secureguard-system \
  --create-namespace \
  --set openbao.externalUrl=https://my-vault.company.internal:8200
```

**Example — a cloud provider (no vault to deploy at all):**

```bash
helm install secureguard oci://quay.io/kubermatic/helm-charts/secureguard \
  --namespace secureguard-system \
  --create-namespace
```

*Note: With any external provider you configure the `SecretStore` resources to
authenticate against that provider (e.g. Kubernetes auth for Vault/OpenBao, IRSA
for AWS, Workload Identity for GCP). The dashboard, proxy, and ESO behave
identically regardless of which provider you choose.*

### 3. Bring Your Own ESO
If your target clusters already have the External Secrets Operator installed and managed by another platform team, disable the bundled ESO sub-chart. The dashboard and proxy still work with the existing ESO installation — SecureGuard simply skips installing its own.

```bash
helm install secureguard oci://quay.io/kubermatic/helm-charts/secureguard \
  --namespace secureguard-system \
  --create-namespace \
  --set eso.enabled=false
```

The chart does not wire ESO to OpenBao in any mode, so an external ESO needs no
OpenBao-side values from the chart: create the `SecretStore` and the OpenBao role
for its ServiceAccount yourself. The values `openbao.kubernetesAuth.serviceAccounts`
and `namespaces` that earlier chart versions used for this were removed, and the
install fails if you still set them (see [Upgrade Guides]({{< ref "../upgrade-guides/#openbao-opt-in-and-no-default-eso-store" >}})).

*Note: This only disables the ESO sub-chart. Dex and OpenBao still deploy according to their own toggles (`dex.enabled`, `openbao.enabled`) — combine flags as needed for your environment. The [SG Agent]({{< ref "../architecture/" >}}) also auto-discovers externally installed ESO instances on managed clusters and surfaces them read-only in the dashboard.*

---

## Install Order (DNS & TLS)

On a cloud cluster the ingress load-balancer address only exists **after** the
chart is installed, and cert-manager can only issue a certificate once DNS
resolves to that address. Follow this order for a first install with ingress +
TLS enabled:

1. **Install the chart** with ingress enabled and your hostname(s) set (see the
   [Ingress & TLS](#ingress--tls) values). The dashboard, Dex, and OpenBao come
   up, but TLS is not valid yet.
2. **Read the load-balancer address** the ingress controller was assigned:
   ```bash
   kubectl get ingress -n secureguard-system
   kubectl get svc -n <ingress-controller-namespace> \
     -o jsonpath='{.items[*].status.loadBalancer.ingress[*].hostname}{"\n"}'
   ```
3. **Create the wildcard DNS record** (e.g. `*.secureguard.example.com`)
   pointing at that hostname/IP. Wait for it to propagate.
4. **cert-manager issues `secureguard-tls`.** Once DNS resolves, the ACME
   HTTP-01/DNS-01 challenge completes and the certificate Secret becomes `Ready`:
   ```bash
   kubectl get certificate -n secureguard-system
   ```
5. **Grant RBAC bindings.** The chart ships none, so a user who authenticates
   with no bindings logs in and gets `403 Forbidden` for every resource. Bind
   your users or OIDC groups before first login — see
   [User Authorization]({{< ref "../advanced-configuration/#user-authorization-rbac-via-impersonation" >}}).
6. **Verify the install.** The chart ships an end-to-end check covering the
   CRDs, Dex discovery, and (when `openbao.enabled=true`) OpenBao unsealing:
   ```bash
   helm test secureguard --namespace secureguard-system
   ```
7. **Log in** at `https://secureguard.example.com`.

{{% notice info %}}
No component restart is required between these steps. The proxy performs OIDC
discovery against Dex with automatic retry/back-off, so it **self-heals** once
the certificate is issued and Dex becomes reachable over HTTPS — you do not need
to restart the proxy after `secureguard-tls` goes `Ready`.
{{% /notice %}}

---

## Dev Mode for Testing

When you enable the bundled OpenBao (`openbao.enabled=true`) it runs as a 3-node Raft HA cluster that the chart initializes and unseals for you. For local development or testing you usually don't want three replicas or persistent state — enable `dev` mode instead, where OpenBao runs as a single in-memory node that is automatically unsealed but loses all data on restart:

```bash
helm install secureguard oci://quay.io/kubermatic/helm-charts/secureguard \
  --namespace secureguard-system \
  --create-namespace \
  --set 'imagePullSecrets[0].name=secureguard-pull' \
  --set 'global.imagePullSecrets[0].name=secureguard-pull' \
  --set openbao.enabled=true \
  --set openbao.server.dev.enabled=true \
  --set openbao.init.enabled=false \
  --set openbao.kubernetesAuth.enabled=false \
  --set openbao.oidc.enabled=false \
  --set dex.staticAdmin.enabled=true \
  --set auth.oidc.clientSecret="$(openssl rand -hex 32)"
```

`secureguard-pull` is the pull Secret from the [prerequisites](#prerequisites). Dev-mode OpenBao starts initialized and unsealed with a known root token, so this command switches off the chart's init and config Jobs (`openbao.init.enabled=false`, `openbao.kubernetesAuth.enabled=false`). OpenBao then gets no OIDC or Kubernetes auth setup from the chart.

{{% notice warning %}}
Dev mode is intended only for disposable test clusters. Secrets are stored in-memory and will be lost when the pod restarts. Dev-mode OpenBao starts unsealed with a well-known root token, so it must stay cluster-internal: the chart **refuses to render** `openbao.server.dev.enabled` together with `openbaoIngress.enabled`, `routes.openbao.enabled` (with `gateway.enabled`), the sub-chart's `openbao.server.ingress`, `route`, `gateway.httpRoute` or `gateway.tlsRoute`, a `LoadBalancer` Service (`openbao.ui.serviceType` or `openbao.server.service.type`), `openbao.server.hostNetwork`, or `openbao.extraObjects`. There is no override. `NodePort` is still allowed for local kind clusters. Do not use dev mode in production.
{{% /notice %}}

### Local kind / NodePort access (no Ingress)

Without an Ingress, expose the dashboard and Dex via NodePorts and map them in
your kind config (`extraPortMappings` for 30080 and 30556). The proxy pod reaches
Dex at the OIDC issuer, so use the kind node's container IP as the issuer —
`localhost` would point at the pod itself. The browser reaches Dex at
`localhost:30556` instead: `auth.oidc.dexPublicUrl` rewrites only the login
redirect. The node IP alone is not enough on Docker Desktop (macOS, Windows),
which does not route container IPs to the host:

```bash
NODE_IP=$(docker inspect <cluster>-control-plane \
  --format '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}')

helm install secureguard oci://quay.io/kubermatic/helm-charts/secureguard \
  --namespace secureguard-system --create-namespace \
  --set service.type=NodePort --set service.nodePort=30080 \
  --set dex.service.type=NodePort --set dex.service.ports.http.nodePort=30556 \
  --set dex.config.issuer=http://${NODE_IP}:30556/dex \
  --set auth.oidc.dexPublicUrl=http://localhost:30556 \
  --set auth.oidc.redirectUri=http://localhost:30080/api/auth/callback \
  --set auth.oidc.clientSecret=$(openssl rand -hex 16) \
  --set dex.staticAdmin.enabled=true \
  --set 'imagePullSecrets[0].name=secureguard-pull' \
  --set 'global.imagePullSecrets[0].name=secureguard-pull' \
  --set openbao.enabled=true \
  --set openbao.server.dev.enabled=true \
  --set openbao.init.enabled=false \
  --set openbao.kubernetesAuth.enabled=false \
  --set openbao.oidc.enabled=false \
  --set openbao.server.ha.enabled=false \
  --set openbao.server.standalone.enabled=true \
  --set openbao.server.dataStorage.enabled=false \
  --set openbao.server.auditStorage.enabled=false
```

As in the dev-mode command above, the init and config Jobs are off because dev-mode OpenBao is already initialized and unsealed, so OpenBao gets no OIDC or Kubernetes auth setup.

The dashboard is then served at `http://localhost:30080`. If you change
`dex.config.issuer` on an existing release, restart both Dex and the dashboard
afterwards — Dex does not reload its config Secret and the proxy caches OIDC
discovery:

```bash
kubectl -n secureguard-system rollout restart deploy secureguard-dex secureguard
```

If you want persistent storage but only a single node (e.g. a small staging cluster), run the standalone `file` backend instead of Raft HA:

```bash
helm install secureguard oci://quay.io/kubermatic/helm-charts/secureguard \
  --namespace secureguard-system \
  --create-namespace \
  --set openbao.enabled=true \
  --set openbao.oidc.enabled=false \
  --set openbao.server.standalone.enabled=true \
  --set openbao.server.ha.enabled=false
```

(Add the client secret and a Dex login method from the [production example](#production-install-example) to this command as well.)

{{% notice tip %}}
**Node sizing.** Even the default (non-dev) install schedules a fair number of
pods — dashboard + proxy, Dex, three OpenBao replicas, and the ESO
controller/webhook/cert-controller — plus the init/config hook Jobs. For a
local `kind`/minikube walkthrough, prefer dev mode (single in-memory OpenBao,
no PVCs) on a node with at least ~4 vCPU / 8 GiB free; the full Raft HA default
additionally needs a working `StorageClass` and enough headroom for three
persistent OpenBao replicas.
{{% /notice %}}

---

## Uninstalling

```bash
helm uninstall secureguard --namespace secureguard-system
```

These things outlive the release and must be removed by hand if you are decommissioning rather than reinstalling:

- **OpenBao data PVCs** — one per Raft replica. StatefulSet volume claims are never garbage-collected by Helm. Removing them destroys your secrets.
- **`<fullname>-openbao-keys`** — written by the init Job, so it is not part of the release. Keep it if you intend to reinstall against the same PVCs.
- **`<fullname>-dex-admin`** — only exists if you enabled the demo static admin; carries `helm.sh/resource-policy: keep`.
- **`<fullname>-openbao-oidc`** — the generated secret of OpenBao's Dex client; carries `helm.sh/resource-policy: keep`. Only exists if the chart created it, that is with OpenBao's Dex sign-in on and no `auth.existingSecret`.
- **External Secrets Operator CRDs** — the chart sets `helm.sh/resource-policy: keep` on them (`external-secrets.crds.annotations`), so `helm uninstall` leaves the CRDs **and every ExternalSecret, SecretStore, ClusterSecretStore and PushSecret** in the cluster. Deleting a CRD deletes all objects of that kind, so remove them only when you want that, and in the order below.
- **SecureGuard CRDs** — installed by a pre-install hook Job rather than from `crds/`, so Helm does not track them: `esodeployments.deploy.secureguard.io`, `esoversions.deploy.secureguard.io`, `sgagents.agent.secureguard.io`, `federationservers.federation.secureguard.io`, `federationauthorizations.federation.secureguard.io`. Removing a CRD also removes every custom resource of that kind.
- **Catalog-managed `ESOVersion` resources** — applied by the starter catalog hook Job, so `helm uninstall` does not remove them. Delete them with `kubectl delete esoversion -l app.kubernetes.io/managed-by=secureguard-eso-catalog`.

**Removing the ESO CRDs and their objects.** Delete the objects while the External Secrets Operator is still running, then uninstall, then delete the CRDs. ExternalSecrets carry a finalizer that only the ESO controller clears, so objects deleted after the controller is gone can stay stuck in `Terminating`. Deleting an ExternalSecret can also delete the Kubernetes Secret it created, depending on its target `creationPolicy`; check the targets first. If you uninstall first, deleting a namespace that still holds an ExternalSecret hangs on that finalizer.

```bash
kubectl delete clusterexternalsecrets.external-secrets.io --all
kubectl delete clusterpushsecrets.external-secrets.io --all
kubectl delete externalsecrets.external-secrets.io --all --all-namespaces
kubectl delete pushsecrets.external-secrets.io --all --all-namespaces
kubectl delete secretstores.external-secrets.io --all --all-namespaces
kubectl delete clustersecretstores.external-secrets.io --all
helm uninstall secureguard --namespace secureguard-system
kubectl get crds -o name | grep '\.external-secrets\.io$' | xargs kubectl delete
```

On Enterprise installs, delete the ESODeployments after the ExternalSecrets and before `helm uninstall`, while the SG Agent still runs. If you ran `helm uninstall` first, an ESODeployment can keep the finalizer `agent.secureguard.io/cleanup`, because the SG Agent that removes it is already gone. Remove it by hand so the namespace and the SecureGuard CRDs can be deleted:

```bash
kubectl patch esodeployment <name> --namespace <namespace> --type merge --patch '{"metadata":{"finalizers":null}}'
```

This skips the cleanup of the ESO objects the agent created for that ESODeployment, so delete them yourself if the cluster stays in use.

Set `external-secrets.installCRDs=false` if you manage the CRDs yourself, but not in the same upgrade that first installs a chart version with the kept CRDs: upgrade once with `true`, then switch, or Helm deletes the CRDs of the older release and every object of those kinds with them. The old key `eso.installCRDs` was never read; setting it to `false` now fails the render.

The kept CRDs still name the release that installed them. Reinstalling with the same release name and namespace works and Helm adopts them; installing under a different release name or namespace is refused with `invalid ownership metadata` until you delete the CRDs as shown above.

{{% notice warning %}}
Removing the PVCs or `<fullname>-openbao-keys` makes the stored secrets unrecoverable. Confirm your escrowed copy of the unseal keys first.
{{% /notice %}}

---

## Production Hardening

When moving to production, several configurations MUST be applied to ensure a secure, resilient platform. This section covers the availability-oriented settings; for the full security checklist (authentication, RBAC, container security, CSP), work through the [Security Hardening guide]({{< ref "../security-hardening/" >}}).

### High Availability (HA)

High Availability with Raft integrated storage is the **chart default** for the bundled OpenBao (once you set `openbao.enabled=true`): OpenBao runs as a 3-node cluster, each replica keeping its own copy of the data (no external Consul/etcd needed). Use an odd replica count (3 or 5) so leader elections always have a quorum, and size the data storage for your secret volume.

```yaml
openbao:
  enabled: true
  server:
    ha:
      enabled: true
      replicas: 3       # odd number for quorum
      raft:
        enabled: true
    dataStorage:
      enabled: true
      size: 20Gi
```

### OpenBao Self-Initialization & Unsealing

A freshly deployed OpenBao is **sealed** and must be initialized and unsealed before it can serve secrets. The chart automates this so no manual `operator init`/unseal is required (`openbao.init.enabled`, default `true`):

- A weight-0 post-install/upgrade hook Job runs `operator init` on the leader, unseals it, bootstraps Kubernetes auth + a chart admin role, **revokes the root token** — it is used once in memory and never persisted — and only then unseals the remaining Raft nodes, so a stuck follower cannot leave the token unrevoked (a rerun or the unseal CronJob finishes the unseal). The root token is revoked after the first initialisation, also when the Kubernetes auth bootstrap is off, unless a bootstrap step fails: the Job then stops before the revoke and the token stays valid (see [Troubleshooting]({{< ref "../troubleshooting/#install-or-upgrade-fails-in-the-openbao-init-job-error-lines" >}}) for how to revoke it).
- The Shamir unseal **key shares** are stored in the `<fullname>-openbao-keys` Secret (`keyShares: 5`, `keyThreshold: 3` by default). The Job creates the empty Secret before it initialises OpenBao, stores the shares in one write and reads them back before it unseals anything. If OpenBao is not initialised but the Secret already holds shares, the Job refuses to initialise and does not overwrite them; if OpenBao is initialised but the Secret is missing or empty, the Job stops and tells you how to recover (see [Troubleshooting]({{< ref "../troubleshooting/#install-or-upgrade-fails-in-the-openbao-init-job-error-lines" >}})).
- The Job runs once (`backoffLimit: 0`) with a 10 minute deadline instead of retrying or hanging, so run `helm install` and `helm upgrade` with `--timeout 10m` or more.

{{% notice warning %}}
**Back up the `<fullname>-openbao-keys` Secret — immediately after the first install, as a day-one step.** Without the unseal keys you cannot unseal OpenBao and your secrets are unrecoverable. Copy it out of the cluster to your organization's secrets manager / offline escrow (do **not** leave the only copy in the same cluster it protects), then verify you can read it back:

```bash
kubectl get secret <fullname>-openbao-keys -n secureguard-system -o yaml > openbao-keys.backup.yaml
```

The written file holds the key shares in plain text; delete it once it is in escrow.

For break-glass admin access (the root token is revoked after init and never persisted), run `bao operator generate-root` using the stored key shares.
{{% /notice %}}

```yaml
openbao:
  init:
    enabled: true        # self-init + unseal (default)
    keyShares: 5
    keyThreshold: 3
    # secretName: ""     # defaults to <fullname>-openbao-keys
```

**Restart behavior (Shamir seal).** With the default Shamir seal, a pod that restarts comes back **sealed**, and the OpenBao StatefulSet's `OnDelete` update strategy means an upgrade does not replace the pods for you. The init hook re-unseals every node on each `helm upgrade`. Between upgrades, the **unseal CronJob re-unseals any sealed node**. It is on by default whenever the chart initialises OpenBao (`openbao.enabled`, `openbao.init.enabled` and `openbao.init.unsealCronJob.enabled`, and not dev mode):

```yaml
openbao:
  init:
    unsealCronJob:
      enabled: true          # default
      schedule: "*/5 * * * *"
```

The CronJob does not run overlapping jobs, makes one attempt per run and stops after 4 minutes. Its ServiceAccount can read only the `<fullname>-openbao-keys` Secret. With KMS auto-unseal, set `enabled: false` (see below).

### Automatic Unsealing with a KMS (higher security)

For the strongest posture — survives restarts with no unseal key shares stored in a Secret — use **KMS auto-unseal** instead of Shamir self-init. Disable the init Job and add a `seal` stanza to the Raft config so OpenBao unseals itself against your cloud KMS on every start:

```yaml
openbao:
  enabled: true
  server:
    ha:
      enabled: true
      replicas: 3
      raft:
        enabled: true
        config: |
          ui = true
          listener "tcp" { tls_disable = 1
            address = "[::]:8200" cluster_address = "[::]:8201" }
          storage "raft" { path = "/openbao/data"
            retry_join { leader_api_addr = "http://<rel>-openbao-0.<rel>-openbao-internal:8200" }
            retry_join { leader_api_addr = "http://<rel>-openbao-1.<rel>-openbao-internal:8200" }
            retry_join { leader_api_addr = "http://<rel>-openbao-2.<rel>-openbao-internal:8200" } }
          seal "awskms" {
            region     = "eu-west-1"
            kms_key_id = "alias/openbao-unseal"
          }
          service_registration "kubernetes" {}
  init:
    enabled: false       # KMS unseals automatically; no self-init Job or key-shares Secret
    unsealCronJob:
      enabled: false     # nothing to unseal with the stored shares
```

OpenBao also supports `gcpckms`, `azurekeyvault`, and `transit` seal types — swap the `seal` stanza accordingly.

Without the init Job nobody initializes OpenBao for you, and the config Job needs an admin token for its first run. On the first install:

1. Install with your values file and `--set openbao.kubernetesAuth.enabled=false`, so the config Job does not run yet.
2. Initialize OpenBao by hand. With a KMS seal this returns **recovery keys**, not unseal keys; keep them and the root token safe. The other nodes join through `retry_join` and unseal through KMS on their own.
   ```bash
   kubectl exec -n secureguard-system <rel>-openbao-0 -- bao operator init
   ```
3. Store the root token in a Secret in the release namespace, under the key `token` (`openbao.config.tokenSecret.key`).
4. Run `helm upgrade` with your values file plus `--set openbao.kubernetesAuth.enabled=true --set openbao.config.tokenSecret.name=<secret>`. The config Job uses the token to set up Kubernetes auth and the chart admin role.
5. Delete the Secret, run `helm upgrade` once more with your values file only (so `openbao.config.tokenSecret.name` is unset again), and revoke the root token (`bao token revoke -self`, logged in with that token).

See [Upgrade Guides → OpenBao bootstrap token]({{< ref "../upgrade-guides/#openbao-bootstrap-token-for-installs-without-the-init-job" >}}).

### Dex issuer served by a private CA

OpenBao fetches the Dex discovery document itself when the chart writes its OIDC configuration. If the Dex issuer URL is served with a certificate from a private or internal CA, that write fails with an x509 `unknown authority` error. Give OpenBao the CA with `openbao.oidc.discoveryCA`:

```bash
kubectl create secret generic dex-ca --namespace secureguard-system --from-file=ca.crt=./ca.crt
```

```yaml
openbao:
  oidc:
    discoveryCA:
      existingSecret: dex-ca   # Secret in the release namespace holding the PEM certificate
      key: ca.crt              # key inside the Secret (default)
```

- The chart takes only the Secret's name and key, never the PEM itself. The Secret must exist **before** the install or upgrade.
- The Secret is mounted read-only into the OpenBao config hook Job and the reconcile CronJob, and passed to OpenBao as `oidc_discovery_ca_pem`. The volume is not optional: if the Secret or the key is missing, the config Job pod cannot start, and the hook waits until the Helm timeout or the Job's deadline (`activeDeadlineSeconds`, about 11 minutes by default), whichever comes first. If the pod runs but the file is missing or empty, the run fails with an error before it writes any OIDC configuration (it never skips silently). The schema accepts only a valid Secret name and a key of letters, digits, `-`, `_` and `.`.
- With `existingSecret` empty (the default), OpenBao trusts only its system CAs, and nothing about the config Job or CronJob changes.
- **Rotating the CA:** update the Secret and run `helm upgrade`. The hook Job writes the OIDC configuration again, but the reconcile CronJob never overwrites a configuration that exists, so it does not pick up the new CA on its own.

### Ingress & TLS
Ensure that traffic to the SecureGuard dashboard, the proxy, and OpenBao is encrypted via TLS. The chart provides **three independent ingress blocks**: `ingress` (dashboard + proxy), `dexIngress` (Dex, exposed at `/dex` on the dashboard host), and `openbaoIngress` (OpenBao UI/API on its own hostname). Configure Ingress annotations to use a tool like cert-manager for automatic certificate provisioning.

```yaml
ingress:
  enabled: true
  className: "nginx"
  annotations:
    cert-manager.io/cluster-issuer: "letsencrypt-prod"
  hosts:
    - host: secureguard.yourdomain.com
      paths:
        - path: /
          pathType: ImplementationSpecific
  tls:
    - secretName: secureguard-tls
      hosts:
        - secureguard.yourdomain.com
```

#### Gateway API instead of Ingress

To use the [Gateway API](https://gateway-api.sigs.k8s.io/) instead of an Ingress, set `gateway.enabled=true`. It cannot be combined with `ingress.enabled` (the render fails). The cluster needs the Gateway API CRDs and a controller that implements them. With `gateway.create=true` the chart creates the Gateway from `gateway.gatewayClassName`. With `gateway.create=false` the HTTPRoutes attach to an existing Gateway named in `gateway.gatewayRef`, and the Gateway's owner decides its listeners and certificates.

With `gateway.create=true` and `gateway.listeners.https.enabled=true`, the chart renders **one HTTPS listener per hostname**, each with its own `hostname` and its own certificate Secret. Only the hosts of enabled routes get a listener, and a host that two routes share gets one listener:

| Listener | Serves | Default certificate Secret |
|---|---|---|
| `https-dashboard` | `gateway.hostnames.dashboard` (and Dex, when `gateway.hostnames.dex` is empty or equal to it) | `<fullname>-dashboard-tls` |
| `https-dex` | `gateway.hostnames.dex`, only when it differs from the dashboard host and `dex.enabled` and `routes.dex.enabled` are true | `<fullname>-dex-tls` |
| `https-openbao` | `gateway.hostnames.openbao`, when `openbao.enabled` and `routes.openbao.enabled` are true | `<fullname>-openbao-tls` |

`<fullname>` is the release name followed by `-secureguard`, or just the release name when it already contains `secureguard` (for example `secureguard-dashboard-tls` for a release named `secureguard`). Each HTTPRoute attaches to the listener of its own host. The plain `http` listener has no hostname and only carries the redirect to HTTPS (a 301, which turns a POST into a GET, so API clients must call the `https://` URL directly). The chart never renders a listener without a hostname, and with HTTPS on but no enabled route to serve, the render fails.

```yaml
gateway:
  enabled: true
  create: true
  gatewayClassName: example-gateway-class   # the GatewayClass of your controller
  annotations:
    cert-manager.io/cluster-issuer: "letsencrypt-prod"
  hostnames:
    dashboard: secureguard.example.com
    openbao: openbao.secureguard.example.com
  listeners:
    https:
      enabled: true
routes:
  dashboard:
    enabled: true
  dex:
    enabled: true        # serves /dex on the dashboard host
  openbao:
    enabled: true
dex:
  config:
    issuer: https://secureguard.example.com/dex
auth:
  oidc:
    redirectUri: https://secureguard.example.com/api/auth/callback
```

- **cert-manager:** cert-manager's Gateway integration issues a certificate for every listener that has a hostname, so the annotation in `gateway.annotations` is enough to get one Secret per listener under the default names above. Without an issuer annotation, create those Secrets yourself before the install.
- **One certificate for all hosts:** set `gateway.listeners.https.certificateRefs` (a list of `name`, optionally `namespace`) to use your own Secret, for example a wildcard certificate. The value is applied to **every** HTTPS listener and replaces the default per-listener names.

{{% notice warning %}}
**Upgrading from an earlier chart?** The single `https` listener is now `https-dashboard`, `https-dex` and `https-openbao`. Anything of your own that references the listener named `https` (HTTPRoutes, policies) must use the new names. See [Upgrade Guides]({{< ref "../upgrade-guides/#gateway-https-listeners-are-per-hostname-action-required" >}}).
{{% /notice %}}

{{% notice tip %}}
The chart no longer ships a `values-production.yaml`. Use the [production install example](#production-install-example) above as the base for your own values file.
{{% /notice %}}

### Tenant Isolation
For multi-tenant environments, the recommendation is deploying distinct secrets management vaults to limit the blast radius. You can deploy multiple, namespace-scoped instances of OpenBao behind the SecureGuard dashboard, isolating teams at the infrastructure level. For lighter-weight, policy-level isolation within a single instance, OpenBao's namespace feature is an alternative — see [OpenBao Basics]({{< ref "../openbao-basics/" >}}).

### OpenBao UI Exposure
The bundled OpenBao ships with its web UI enabled. In production, either serve it only via an authenticated, TLS-terminated ingress (`openbaoIngress`) or disable it entirely:

```yaml
openbao:
  ui:
    enabled: false
```

---

## RBAC, Network Policies & Resource Limits

The SecureGuard Helm chart includes templates for RBAC, network policies, and resource limits. These are critical for production deployments.

### RBAC

The chart provisions a dedicated `ServiceAccount`, `ClusterRole`, and `ClusterRoleBinding` for each component. The proxy's ClusterRole deliberately grants **no standing read access** to ExternalSecrets, SecretStores, or Secrets: every Kubernetes API request is impersonated as the logged-in user, so what each user can see and do is governed by the RBAC bound to *their* user/groups — not by the proxy's own permissions. The proxy itself holds only the `impersonate` verb plus narrow bookkeeping permissions (SGAgent registration and per-cluster kubeconfig Secret access). See [User Authorization]({{< ref "../advanced-configuration/#user-authorization-rbac-via-impersonation" >}}) and [RBAC Configuration]({{< ref "../security-hardening/#rbac-configuration" >}}).

```yaml
serviceAccount:
  create: true
  # Set to false and provide `name` to run the proxy as a ServiceAccount you manage
```

`serviceAccount.create` and `serviceAccount.name` apply to the proxy only. With `create: false` the chart skips the proxy's ServiceAccount and RBAC, so grant the account you name the proxy's rules yourself, including `create` on `subjectaccessreviews.authorization.k8s.io` in the Enterprise editions. The SG Agent and the federation broker always run as the chart's own ServiceAccounts, with their ClusterRoles and bindings, so the user who installs or upgrades the chart must be allowed to create ClusterRoles and ClusterRoleBindings when either is enabled. `serviceAccount.annotations` (for example a cloud IAM role) go to the accounts the chart creates for the proxy and the SG Agent, never to the broker's.

### Network Policies

The chart includes optional `NetworkPolicy` resources that restrict ingress and egress traffic to the SecureGuard components. Enable these in production to limit the blast radius of a potential compromise:

```yaml
networkPolicy:
  enabled: true
  # Restricts proxy ingress to the Ingress controller
  # Restricts proxy egress to the Kubernetes API server and OpenBao
```

The chart also creates ingress-only policies for the bundled Dex and OpenBao by default, independent of `networkPolicy.enabled`.

For the full policy details and a custom-policy example, see [Security Hardening → Network Policies]({{< ref "../security-hardening/#network-policies" >}}).

### Resource Limits

Always set resource requests and limits for all SecureGuard components in production. The chart exposes these under each component's `resources` key:

```yaml
proxy:
  resources:
    requests:
      cpu: 100m
      memory: 128Mi
    limits:
      cpu: 500m
      memory: 256Mi

dashboard:
  resources:
    requests:
      cpu: 50m
      memory: 64Mi
    limits:
      cpu: 200m
      memory: 128Mi
```

`dashboard.resources` and `proxy.resources` replace the shared top-level `resources` for their container when set; they are not merged with it. The chart also sets defaults for Dex (`dex.resources`), Reloader (`reloader.resources`) and the CRD install hook (`crds.resources`); see [Upgrade Guides]({{< ref "../upgrade-guides/" >}}).
