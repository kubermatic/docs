+++
title = "Getting Started"
date = 2026-06-13T09:00:00+02:00
weight = 1
description = "Quickly deploy Kubermatic SecureGuard in a local or development environment and watch your first secret sync end-to-end."
+++

This guide will walk you through quickly deploying Kubermatic SecureGuard in a local or development environment. This deployment bundles OpenBao (in dev mode), the Dex OIDC provider, External Secrets Operator (ESO), and the SecureGuard dashboard UI.

{{% notice warning %}}
This guide is intended for development and local testing. Do not use `dev` mode secrets for production workloads. For production deployments, refer to the [Installation]({{< ref "../installation/" >}}) guide.
{{% /notice %}}

## What You'll Have at the End

A local SecureGuard you can log into, showing how a secret flows from the vault
to your apps:

```text
 OpenBao (vault)  ──ESO syncs──▶  Kubernetes Secret  ──▶  your app
        ▲                                  │
        └────  you watch it all from the SecureGuard dashboard  ────┘
```

If any of the terms below (ESO, OpenBao, SecretStore, OIDC, Dex) are new, keep
the [Glossary]({{< ref "../glossary/" >}}) handy — each is defined in one line.

## Prerequisites

{{% notice note %}}
At the moment, you need to be invited to get access to Kubermatic's Docker repository before you can install SecureGuard.
Please [contact sales](mailto:sales@kubermatic.com) to receive your credentials.
{{% /notice %}}

Before you begin, ensure you have the following installed:
*   [Docker Engine](https://docs.docker.com/engine/install/) 24+
*   [Helm](https://helm.sh/docs/intro/install/)
*   [kind](https://kind.sigs.k8s.io/) and `kubectl`. This walkthrough creates a local kind cluster and reaches the dashboard and Dex through NodePorts, so no Ingress is needed.

## Quickstart Deployment

1. **Create a kind Cluster**
   Save this config as `kind-config.yaml`. It maps the dashboard (30080) and Dex (30556) NodePorts to your machine:
   ```yaml
   kind: Cluster
   apiVersion: kind.x-k8s.io/v1alpha4
   nodes:
     - role: control-plane
       extraPortMappings:
         - containerPort: 30080
           hostPort: 30080
         - containerPort: 30556
           hostPort: 30556
   ```
   Then create the cluster:
   ```bash
   kind create cluster --name secureguard --config kind-config.yaml
   ```

2. **Create the Pull Secret**
   SecureGuard's images are served from a private Quay repository, so the chart needs registry credentials before it can pull.
   ```bash
   kubectl create namespace secureguard-system
   kubectl create secret docker-registry secureguard-pull \
     --namespace secureguard-system \
     --docker-server=quay.io \
     --docker-username='<robot-user>' \
     --docker-password='<robot-token>'
   ```

3. **Install the Helm Chart**
   Deploy the chart directly from the Kubermatic Quay.io registry into your cluster under the `secureguard` release name. The chart will automatically install all required Custom Resource Definitions (CRDs) for the External Secrets Operator.

   The dashboard reaches Dex at its issuer URL from inside the cluster, so the issuer uses the kind node's IP address. Your browser reaches Dex at `localhost:30556` instead, which `auth.oidc.dexPublicUrl` sets:
   ```bash
   NODE_IP=$(docker inspect secureguard-control-plane \
     --format '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}')

   helm install secureguard oci://quay.io/kubermatic/helm-charts/secureguard \
     --namespace secureguard-system \
     --set 'imagePullSecrets[0].name=secureguard-pull' \
     --set 'global.imagePullSecrets[0].name=secureguard-pull' \
     --set service.type=NodePort --set service.nodePort=30080 \
     --set dex.service.type=NodePort --set dex.service.ports.http.nodePort=30556 \
     --set dex.config.issuer=http://${NODE_IP}:30556/dex \
     --set auth.oidc.dexPublicUrl=http://localhost:30556 \
     --set auth.oidc.redirectUri=http://localhost:30080/api/auth/callback \
     --set auth.oidc.clientSecret="$(openssl rand -hex 32)" \
     --set dex.staticAdmin.enabled=true \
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

   This is a throwaway demo install. The OIDC client secret is required (the install fails without it), and the static admin and the bundled dev-mode OpenBao are both off by default and only enabled here for the walkthrough.

   Dev-mode OpenBao starts initialized and unsealed, so the chart's init and config Jobs are switched off; the walkthrough uses ESO's `fake` provider and needs no OpenBao auth. The `openbao.server.*` settings run a single in-memory OpenBao pod with no volumes. OpenBao sign-in through Dex is switched off because the demo does not expose the OpenBao UI.

   For a real deployment, use the [Production Install Example]({{< ref "../installation/#production-install-example" >}}).

   Omitting `--version` installs the latest published chart. To pin a specific
   release, add `--version <chart-version>` — see the
   [Upgrade Guides]({{< ref "../upgrade-guides/" >}}) before moving between versions.

4. **Verify the Deployment**
   Ensure all pods have started and are reporting `Running` status:
   ```bash
   kubectl get pods -n secureguard-system
   ```
   You should see the dashboard pod (UI and backend proxy), Dex, the ESO controllers and, because this demo enables it, OpenBao.

## Navigating the Dashboard

Once the deployment is up, you need to access the SecureGuard dashboard.

1. **Access the UI**
   Open your browser and navigate to `http://localhost:30080`. The kind port mapping forwards it to the dashboard's NodePort; in production you would configure an Ingress or Gateway instead.

2. **Logging In via Dex**
   Authentication is mandatory, so you are redirected to the Dex OIDC login page. The demo install above enabled the static admin user (`dex.staticAdmin.enabled=true`), which has the email `admin@secureguard.local` and an **auto-generated password**. The chart provisions no static admin by default. Retrieve the password from the `secureguard-dex-admin` Secret:

   ```bash
   kubectl get secret secureguard-dex-admin \
     -n secureguard-system \
     -o jsonpath='{.data.password}' | base64 -d && echo
   ```

   The same command is printed in the Helm chart's post-install notes. For any non-local deployment, leave the static admin disabled and connect a real identity provider instead — see [Static Admin User (demo only)]({{< ref "../security-hardening/#static-admin-user-demo-only" >}}). The Dex client is matched on `auth.oidc.clientId` (default `secureguard`); if you change it, the Dex static client must use the same `id` (see [Installation]({{< ref "../installation/#production-install-example" >}})).

   {{% notice note %}}
   Access is enforced per user: the proxy impersonates the logged-in user on every Kubernetes API request, so what you can see and do is governed by the RBAC bound to your user/groups. A user with no bindings can log in but sees `403` errors until granted access — see [User Authorization]({{< ref "../advanced-configuration/#user-authorization-rbac-via-impersonation" >}}).
   {{% /notice %}}

3. **Grant the Admin User Access**
   The chart intentionally ships **no RBAC bindings for dashboard users** — without one, even the static admin sees only `403` errors. For this local walkthrough, bind `cluster-admin` to the static admin user:

   ```bash
   kubectl create clusterrolebinding secureguard-local-admin \
     --clusterrole=cluster-admin \
     --user=admin@secureguard.local
   ```

   {{% notice warning %}}
   `cluster-admin` is acceptable only for a throwaway local cluster. For real deployments, create least-privilege Roles/ClusterRoles per team — see [User Authorization]({{< ref "../advanced-configuration/#user-authorization-rbac-via-impersonation" >}}).
   {{% /notice %}}

### Understanding the Security Model Basics

As you explore the dashboard, keep the following security principles in mind:

*   **Secrets are Masked by Default:** When viewing the status of an `ExternalSecret`, the actual secret values retrieved from OpenBao are masked (`••••••••`). The proxy redacts all secret values before they reach the browser — there is no mechanism to reveal them in the UI.
*   **No Direct API Exposure:** The browser UI never contacts the Kubernetes API server directly. All API calls pass through the SecureGuard Backend Proxy, which handles authentication and limits exposed endpoints.
*   **No Plaintext Storage:** Secret values are not stored in URL parameters, browser history, or caches to prevent leakage.

## Create Your First Secret Sync

Let's watch a secret flow end-to-end. To keep this beginner-friendly we'll use
ESO's built-in **`fake` provider**, which returns values baked into the manifest
— so you don't need OpenBao auth, a cloud account, or any credentials to see
syncing work. (In real life the provider would be OpenBao or a cloud vault.)

Remember: the dashboard is read-mostly, so we **create** the resources with
`kubectl` and then **watch** them in the UI — exactly how you'd work day-to-day.

1. **Save this manifest** as `first-secret.yaml`:

   ```yaml
   # A self-contained demo: a fake "vault" plus an ExternalSecret that reads it.
   apiVersion: external-secrets.io/v1
   kind: ClusterSecretStore
   metadata:
     name: demo-fake-store          # the "how to connect" config (here: fake data)
   spec:
     provider:
       fake:
         data:
           - key: /demo/db
             value: "hunter2"        # the pretend secret value
             version: v1
   ---
   apiVersion: external-secrets.io/v1
   kind: ExternalSecret
   metadata:
     name: demo-db-credentials
     namespace: default
   spec:
     refreshInterval: 1h
     secretStoreRef:
       name: demo-fake-store
       kind: ClusterSecretStore
     target:
       name: demo-db-credentials     # the Kubernetes Secret ESO will create
     data:
       - secretKey: password         # key inside the created Secret
         remoteRef:
           key: /demo/db             # which entry to read from the store
           version: v1
   ```

2. **Apply it:**

   ```bash
   kubectl apply -f first-secret.yaml
   ```

3. **Watch it in the dashboard:**
   - Open **External Secrets** — `demo-db-credentials` appears and turns
     **Synced** (green) within a few seconds.
   - Open **Secrets** — ESO has created a Kubernetes Secret named
     `demo-db-credentials`, tagged as ESO-managed. Its `password` key is shown
     as `••••••••` — the value never reaches your browser, even in this demo.
   - Click the ExternalSecret and try **Sync Now** to force an immediate refresh.

4. **Clean up** when you're done:

   ```bash
   kubectl delete -f first-secret.yaml
   ```

{{% notice tip %}}
**What just happened?** You defined *where to read from* (the `ClusterSecretStore`) and *what to fetch* (the `ExternalSecret`). ESO did the rest: it created and now keeps a normal Kubernetes `Secret` in sync. The chart creates no default store for you (there is no `openbao-backend` store), so create your own `SecretStore` for a real provider. Swap the `fake` provider for an OpenBao `SecretStore` and the exact same flow works with real, encrypted secrets — see [ESO Basics]({{< ref "../eso-basics/" >}}).
{{% /notice %}}

## Next Steps
Now that you have a local instance running:
*   Tour the dashboard feature by feature in the [User Guide]({{< ref "../user-guide/" >}}).
*   Keep the [Glossary]({{< ref "../glossary/" >}}) handy for any unfamiliar term.
*   Learn how to deploy to a [Production Environment]({{< ref "../installation/" >}}).
*   Explore the [Architecture & Security Model]({{< ref "../architecture/" >}}) to understand how SecureGuard protects your secrets.
