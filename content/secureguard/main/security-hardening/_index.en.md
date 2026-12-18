+++
title = "Security Hardening Guide"
date = 2026-06-13T09:00:00+02:00
weight = 9
description = "Production security best practices for SecureGuard — TLS, OIDC/Dex hardening, RBAC via impersonation, network policies, container security, CSP, and supply-chain controls."
+++

This guide covers security best practices for deploying SecureGuard in production environments. SecureGuard manages Kubernetes Secrets and external secret provider credentials — a security lapse can expose API keys, database passwords, TLS certificates, and cloud provider credentials.

## Core Security Model

SecureGuard operates on a **zero-knowledge** principle for secret values:

- The **Backend Proxy** redacts all secret values (`.data` and `.stringData`) before responses reach the browser
- The **frontend never receives** actual secret content — only metadata (names, namespaces, keys, sync status)
- All secret value fields display `••••••••` unconditionally — there is no "reveal" mechanism
- All mutating API calls go through the proxy — the browser never contacts the Kubernetes API server directly

## TLS Configuration

### Ingress TLS

Always terminate TLS at the ingress layer — base ingress configuration is covered in [Installation → Ingress & TLS]({{< ref "../installation/#ingress--tls" >}}). For hardening, additionally force HTTPS redirects so no session cookie ever travels over plaintext:

```yaml
ingress:
  annotations:
    cert-manager.io/cluster-issuer: "letsencrypt-prod"
    nginx.ingress.kubernetes.io/force-ssl-redirect: "true"
    nginx.ingress.kubernetes.io/ssl-redirect: "true"
```

Apply the same to `dexIngress` and `openbaoIngress` if you expose Dex or the OpenBao UI.

### Internal TLS

For environments requiring end-to-end encryption:
- Configure OpenBao with TLS certificates for API communication
- Use the `caBundle` field in `SecretStore` resources when OpenBao uses a private CA
- Ensure Dex is served over HTTPS with valid certificates

## OIDC / Dex Hardening

### Client Secret (required)

The proxy and Dex authenticate to each other with an OIDC client secret. The chart has **no default** for it: set `auth.oidc.clientSecret` (or reference your own Secret with `auth.existingSecret`), or the install fails with `auth.oidc.clientSecret is required (or set auth.existingSecret)`. The proxy has no built-in default either: it refuses to start without `OIDC_CLIENT_SECRET`. A guessable or empty client secret therefore cannot be deployed by accident. Generate a strong value (for example `openssl rand -hex 32`) and keep it in your secrets manager.

### Static Admin User (demo only)

The static Dex admin user is **off by default** (`dex.staticAdmin.enabled: false`, and `dex.config.enablePasswordDB: false`). It exists for demos and local development. When you enable it (`dex.staticAdmin.enabled: true`), its email is `admin@secureguard.local` by default and its **password is randomly auto-generated** (16 characters) and stored in the `<fullname>-dex-admin` Secret — there is no hardcoded password in the Helm path. `<fullname>` is `<release>-secureguard`, or `<release>` if the release name already contains `secureguard` (see [Installation → Gateway API instead of Ingress]({{< ref "../installation/#gateway-api-instead-of-ingress" >}})). Retrieve it with:

```bash
kubectl get secret <fullname>-dex-admin -n <namespace> -o jsonpath='{.data.password}' | base64 -d
```

With Dex enabled, the chart refuses to install unless Dex has a login method: a connector in `dex.config.connectors` (recommended), the static admin, or your own `dex.config.enablePasswordDB: true` together with `dex.config.staticPasswords`. The error is `Dex has no login method: nobody could sign in. ...`, see [Troubleshooting]({{< ref "../troubleshooting/#install-fails-with-dex-has-no-login-method" >}}).

{{% notice warning %}}
**Local development and CI only:** the raw dev manifests in the source repository (`k8s/dex.yaml`) hardcode static passwords for `admin@secureguard.local` and `viewer@secureguard.local` (bcrypt hash of `admin`). These credentials exist **solely for kind-based local development and CI** and are **never** used by the Helm chart. Do not deploy the raw dev manifests to any shared or production cluster.
{{% /notice %}}

For any non-local deployment, leave the static admin off and federate to a production IDP (see below). If you must enable it on a shared cluster, set a strong `dex.staticAdmin.password` explicitly (or `dex.staticAdmin.existingSecret` with a bcrypt hash) and plan to remove it.

### Configure a Production IDP

Federate authentication to your organization's identity provider:

```yaml
dex:
  config:
    connectors:
    - type: oidc
      id: corporate-sso
      name: "Corporate SSO"
      config:
        issuer: https://sso.yourcompany.com
        clientID: secureguard
        clientSecret: $DEX_CLIENT_SECRET
        redirectURI: https://dex.secureguard.yourdomain.com/callback
```

### Session Security

The proxy uses HTTP-only, SameSite=Lax session cookies with an 8-hour lifetime, and the proxy **enforces** the 8 hours itself: it returns `401` for a session cookie that was signed more than 8 hours ago. Earlier versions only set the 8 hours as the browser's cookie `Max-Age`, while the signed cookie value stayed valid for 30 days, so a cookie copied out of a browser kept working after the browser dropped it. Signing in through `/api/auth/login` always starts from a signed-out session, so an existing cookie cannot be renewed past the 8 hours that way.

What is **not** enforced:

- **No sliding expiry:** an authenticated request does not extend the session. Everyone signs in again after 8 hours.
- **No server-side revocation:** the session lives in a signed cookie and the proxy keeps no session state. Signing out only clears the cookie in the browser; a copy of the cookie stays valid until 8 hours after sign-in. Revoking sessions on the server would need a session store, which is not implemented. Rotating `SESSION_SECRET` invalidates every session.
- **No "remember me":** there is no longer-lived session option.

For enhanced security:

- Set a strong `SESSION_SECRET` (minimum 32 bytes of cryptographically random data)
- Optionally set `auth.sessionEncryptionKey` (`SESSION_ENCRYPTION_KEY`, exactly 32 bytes, for example from `openssl rand -base64 24`) so the cookie is also encrypted and the email, groups and CSRF token in it cannot be read by whoever sees the cookie. It takes effect when the proxy restarts and signs everyone out (see [Advanced Configuration → Environment Variables]({{< ref "../advanced-configuration/#environment-variables" >}}))
- Do not enable "remember me" functionality — this is a secrets dashboard
- Ensure cookies are marked `Secure` (requires HTTPS)

## OpenBao Access

These controls apply when you install the bundled OpenBao (`openbao.enabled=true`; it is off by default). With your own Vault or OpenBao, none of the chart's OpenBao configuration is applied.

- **No default policy for people.** Users who sign in to OpenBao through Dex get only OpenBao's built-in `default` policy through the OIDC role `auth/oidc/role/secureguard`; the chart writes no policy for human users and no longer creates `secureguard-user`, which allowed reading every secret under `secret/`. You decide who gets access, see [OpenBao User Guide → Granting users access]({{< ref "../openbao-basics/#granting-users-access" >}}). The config Job verifies that the role's policies include `default`.
- **No default ESO access.** The chart no longer writes an ESO policy or role (`eso-read`, `eso-role`) and no longer creates the `openbao-backend` ClusterSecretStore. You create the policy and role that ESO needs, scoped to the paths you choose. Releases upgraded from earlier versions keep the objects the old chart wrote until you delete them, see [Upgrade Guides]({{< ref "../upgrade-guides/#openbao-opt-in-and-no-default-eso-store" >}}).
- **The init Job has its own short-lived account.** The OpenBao init Job runs as `<fullname>-openbao-init`, not as the proxy ServiceAccount. Its ServiceAccount, Role and RoleBinding are Helm hooks that Helm deletes once the hooks succeed; if a hook fails they stay until the next upgrade replaces them. The Role allows `get` and `patch` on the unseal-keys Secret by name, and `create` on Secrets in the release namespace, which the Job needs to write that Secret on first initialisation. The API cannot limit `create` by name, so `create` is the only verb the Role holds on every Secret; it cannot read, change or delete any other Secret. The proxy keeps its own Secret access for per-cluster kubeconfig Secrets; what changes is that the Job no longer runs with the proxy's token, which can impersonate any user or group.
- **The OpenBao admin role is bound to a dedicated account.** The `secureguard-admin` Kubernetes-auth role in OpenBao accepts only the `<fullname>-openbao-ops` ServiceAccount, and only with a token whose audience is `openbao`. The config Job and the optional reconcile CronJob log in with a projected token of that audience (10-minute lifetime, read from a file, never passed on a command line). The resulting OpenBao token lives 15 minutes at most and does not carry the `default` policy. The ops ServiceAccount does not mount the Kubernetes API token; only the optional unseal CronJob opts back in, and its Role allows `get` on the unseal-keys Secret by name and nothing else. Before this change the role was bound to the proxy ServiceAccount, so anything that could read the proxy's token could log in to OpenBao as admin. **What this does not stop:** someone who can already create pods with the ops ServiceAccount or call `serviceaccounts/token` for it can mint a token with audience `openbao`. With `federation.eso.enabled`, the federation broker holds `serviceaccounts/token` create cluster-wide, so it has the same reach; the proxy account had that exposure before, and narrowing it is not implemented yet. Installs that initialised OpenBao before this change must rebind the role once: see [Upgrade Guides]({{< ref "../upgrade-guides/#openbao-admin-role-moves-to-a-dedicated-account" >}}).
- **OpenBao sign-in has its own Dex client.** With `openbao.oidc.enabled` (default `true`) and Dex, the chart registers a second Dex client for OpenBao, `openbao.oidc.clientId` (default `openbao`), separate from the dashboard's `auth.oidc.clientId`. The two clients have different secrets and audiences, so an ID token issued for one is not accepted by the other. The OpenBao client's secret is generated into the `<fullname>-openbao-oidc` Secret (kept on uninstall and reused on upgrade), or with `auth.existingSecret` read from the key set in `auth.existingSecretKeys.openbaoOidcClientSecret` (default `openbao-oidc-client-secret`). The chart refuses to render if `openbao.oidc.clientId` equals another Dex client id.
- **The OpenBao CLI callback is off by default.** The chart registers only the OpenBao UI callback (from `openbaoIngress.host`, or from `gateway.hostnames.openbao` on a chart-created HTTPS Gateway) on the OpenBao Dex client and the OpenBao OIDC role. The callback of `bao login -method=oidc`, `http://localhost:8250/oidc/callback`, is not allowed, because any process on a user's machine that listens on port 8250 could receive an authorization code. To use the CLI sign-in, add it to `openbao.oidc.allowedRedirectURIs`, which accepts absolute `http` or `https` URIs without quotes, `$`, backticks or backslashes (the values are written into the config script). OpenBao rejects an OIDC role with no redirect URI, so the chart fails the render when there is none: set `openbaoIngress.host`, serve OpenBao through the chart's HTTPS Gateway (`gateway.hostnames.openbao` plus `routes.openbao.enabled`), set `openbao.oidc.allowedRedirectURIs`, or set `openbao.oidc.enabled=false`.
- **A bootstrap token is only read when you provide one.** With `openbao.init.enabled=false` (for example KMS auto-unseal), the chart no longer assumes the root token `root`. For the first bootstrap you can point `openbao.config.tokenSecret` at a Secret holding an OpenBao admin token; only the config hook Job reads it and the reconcile CronJob never gets it. Anything that can read Secrets in the release namespace can read that token: the proxy Role, the agent and federation Roles (when enabled) and the bundled ESO controller (cluster-wide unless `external-secrets.scopedRBAC=true`). The token also rewrites an existing `admin` policy and `secureguard-admin` role. Create the Secret right before the install, delete it afterwards and unset `openbao.config.tokenSecret.name`. See [Upgrade Guides]({{< ref "../upgrade-guides/#openbao-bootstrap-token-for-installs-without-the-init-job" >}}).
- **Dev mode stays cluster-internal.** Dev-mode OpenBao (`openbao.server.dev.enabled`) is in-memory, starts unsealed, and uses a well-known root token, so it is for disposable test clusters only. The chart refuses to render it together with `openbaoIngress`, a Gateway route (`routes.openbao` with `gateway.enabled`), the sub-chart's ingress or route values, a `LoadBalancer` Service, `hostNetwork` or `openbao.extraObjects`. There is no override and the check is the same in every edition. `NodePort` is still allowed, so a dev-mode OpenBao reachable on a node port of a shared network is still your responsibility.
- **Your changes survive the reconcile CronJob.** The optional reconcile CronJob (`openbao.config.reconcile.enabled`, off by default) only creates missing configuration and never overwrites an existing object. The post-install/upgrade hook Job still writes the chart's values on every install and upgrade, so do not rely on edits to chart-managed objects such as `auth/oidc/role/secureguard` surviving an upgrade: create your own roles and policies instead.

## RBAC Configuration

### Authorization is per-user (impersonation)

SecureGuard does **not** grant its own service account broad access to your secrets. On every Kubernetes API request the proxy impersonates the logged-in user (`Impersonate-User` = email claim, `Impersonate-Group` = groups claim), so **access is decided by the RBAC you bind to your users and OIDC groups**. The proxy's own permissions are limited to impersonation plus a few internal bookkeeping operations.

{{% notice note %}}
A user with no RBAC bindings can log in but gets `403 Forbidden` on every resource. Grant access explicitly — see [Advanced Configuration → User Authorization]({{< ref "../advanced-configuration/#user-authorization-rbac-via-impersonation" >}}) for group- and email-based binding examples and `kubectl auth can-i --as` verification.
{{% /notice %}}

### Least-privilege service accounts

The proxy and the SG Agent run under **separate** service accounts, provisioned by the Helm chart's RBAC templates:

```yaml
# Proxy: only impersonation + SGAgent registration (per-cluster kubeconfig
# Secret access is a namespaced Role, not shown here).
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRole
metadata:
  name: secureguard-proxy
rules:
  - apiGroups: [""]
    resources: ["users", "groups"]
    verbs: ["impersonate"]
  - apiGroups: ["agent.secureguard.io"]
    resources: ["sgagents"]
    verbs: ["create"]
```

The `secureguard-agent` account holds the controller/deployer permissions (SGAgent + ESODeployment reconcile, and the Deployments/ServiceAccounts/Namespaces/ClusterRoles/RoleBindings the deployer creates when installing ESO). It does **not** have impersonation rights, and the proxy does **not** have the agent's deploy rights.

{{% notice note %}}
**Note on impersonation rights:** `impersonate` on `users`/`groups` is a powerful grant — anyone able to use the proxy SA token can act as any user. Protect the proxy pod/SA token accordingly (no token mounting for other workloads, restricted node access), and prefer constraining impersonation to specific users/groups via a `resourceNames` allowlist if your user set is bounded.
{{% /notice %}}

#### Limits on the SG Agent's role bindings

The agent may bind the three ClusterRoles the chart creates for it (for External Secrets Operator, its leader election and Reloader), but not any other role. A ValidatingAdmissionPolicy (`sgAgent.bindingPolicy.enabled`, on by default when `sgAgent.enabled=true`) also limits who those roles can be bound to. For requests from the agent's own service account, a RoleBinding or ClusterRoleBinding must name one of the three roles and only ServiceAccount subjects: `external-secrets` for the two ESO roles and `reloader-*` for the Reloader role. Anything else is denied. Requests from other users are not checked. The policy needs Kubernetes 1.30 or later, the chart's minimum; set `sgAgent.bindingPolicy.enabled=false` only if your cluster rejects the object.

#### Limits on the SG Agent's Deployments and ServiceAccounts

The agent creates, updates and deletes Deployments and ServiceAccounts in the namespaces where ESO and Reloader run. Those namespaces come from the ESODeployments, so the chart cannot list them. A second ValidatingAdmissionPolicy (`sgAgent.writePolicy.enabled`, on by default when `sgAgent.enabled=true`) limits what the agent may write there. For requests from the agent's own service account:

- A ServiceAccount must be named `external-secrets` or `reloader-*`, and a Deployment must run as one of those accounts.
- Every object it writes must carry the label `app.kubernetes.io/managed-by=sg-agent`.
- It may only update or delete an object that already carries that label, so it cannot take over or remove workloads it did not create.

Requests from other users are not checked, and the policy covers the management cluster only, not the accounts the agent uses on registered clusters. The agent can still create labelled objects in any namespace. The policy needs Kubernetes 1.30 or later; set `sgAgent.writePolicy.enabled=false` only if your cluster rejects the object. Narrowing the agent's permissions further is not implemented yet.

{{% notice warning %}}
When you upgrade, a Deployment that an older agent created without the `app.kubernetes.io/managed-by=sg-agent` label can no longer be updated by the agent, so the ESODeployment that owns it cannot reconcile. The simplest fix is to set `sgAgent.writePolicy.enabled=false` for the upgrade and turn it back on once the agent has reconciled: it adds the label to the Deployments it updates, but not to ServiceAccounts, which you label yourself with `kubectl label`. Or, before the upgrade, list the unlabelled objects with `kubectl get deployments,serviceaccounts --all-namespaces -l 'app.kubernetes.io/managed-by!=sg-agent'`, look for the names `external-secrets`, `external-secrets-*` and `reloader-*`, and label the ones the agent created with `kubectl label`. Only Deployments block reconciliation, because the agent never updates a ServiceAccount that already exists; labelling the ServiceAccounts lets the agent delete them with the ESODeployment. If you turned the policy off, run the same `kubectl get` before you turn it back on.
{{% /notice %}}

### Namespace-Scoped Access

For multi-tenant environments, consider using namespaced Roles instead of ClusterRoles to restrict which namespaces the dashboard can access.

## Network Policies

Restrict pod-to-pod communication to only necessary paths:

```yaml
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: secureguard-proxy
spec:
  podSelector:
    matchLabels:
      app: secureguard-proxy
  policyTypes:
    - Ingress
    - Egress
  ingress:
    - from:
        - podSelector:
            matchLabels:
              app: secureguard-ui
      ports:
        - port: 3001
  egress:
    # Allow access to Kubernetes API server
    - to: []
      ports:
        - port: 443
        - port: 6443
    # Allow access to Dex
    - to:
        - podSelector:
            matchLabels:
              app: dex
      ports:
        - port: 5556
```


### Dex and OpenBao policies (on by default)

The chart also creates two ingress-only NetworkPolicies, independent of `networkPolicy.enabled`, whenever the bundled Dex or OpenBao is installed. They need a CNI plugin that enforces NetworkPolicy; on one that does not, the objects are accepted and ignored.

| Component | Who may connect by default |
|---|---|
| OpenBao (`networkPolicy.openbao.enabled`) | Port 8200 from the SecureGuard OpenBao init, config and unseal pods, the `helm test` pod and External Secrets Operator controllers (pods labelled `app.kubernetes.io/name: external-secrets`) in the release namespace and, with the default `networkPolicy.openbao.esoNamespaceSelector: {}`, in every namespace, so the ESO that the SG Agent deploys keeps working. OpenBao's own servers also reach each other on 8200 and 8201. The proxy, agent and federation broker are not allowed. When OpenBao is exposed through `openbaoIngress` or a Gateway route, port 8200 is also open to `networkPolicy.openbao.ingressFrom`, which is any source until you set it. |
| Dex (`networkPolicy.dex.enabled`) | Port 5556 (OIDC over HTTP) from any source, because browsers reach Dex through your Ingress or Gateway controller. Set `networkPolicy.dex.ingressFrom` to your controller to narrow it; the proxy, OpenBao (OIDC discovery) and the `helm test` pod stay allowed. Dex's gRPC (5557) and telemetry (5558) ports are closed to pods. |

Both policies restrict ingress only. Egress is not restricted, because the chart cannot know your API server, KMS or identity provider addresses. Add other clients, for example Prometheus scraping Dex, under `networkPolicy.openbao.extraIngress` or `networkPolicy.dex.extraIngress` (a list of NetworkPolicy ingress rules), or turn a policy off with its `enabled: false`.

{{% notice warning %}}
The ESO rule trusts a pod label. Anyone who can create pods in a namespace that `esoNamespaceSelector` matches can give a pod the `app.kubernetes.io/name: external-secrets` label and reach OpenBao's network port. They still need a valid OpenBao token. Narrow `esoNamespaceSelector` to the namespaces where ESO runs, or set it to `null` to allow only the release namespace. For the same reason the OpenBao policy also admits unlabelled pods in the release namespace on port 8200, which the OpenBao sub-chart's own test pod needs; this adds no access that the label rule does not already give.
{{% /notice %}}

The dashboard and SG Agent policies are opt-in (`networkPolicy.enabled`). When `networkPolicy.enabled: true`, the dashboard policy also allows egress to the in-cluster Dex on port 5556, which sign-in needs.

The Helm chart includes a NetworkPolicy template for the dashboard and SG Agent that can be enabled via `networkPolicy.enabled: true` in your values file.

## Container Security

### Non-Root Execution

All SecureGuard containers run as non-root:
- **Dashboard (nginx)**: Runs as the nginx user
- **Proxy**: Uses `gcr.io/distroless/static-debian12:nonroot` (UID 65534)
- **Agent**: Uses `gcr.io/distroless/static-debian12:nonroot` (UID 65534)

### Read-Only Filesystem

Configure containers with read-only root filesystems where possible:

```yaml
securityContext:
  readOnlyRootFilesystem: true
  runAsNonRoot: true
  allowPrivilegeEscalation: false
  capabilities:
    drop:
      - ALL
```

### Resource Limits

Always set resource requests and limits to prevent resource exhaustion — see [Installation → Resource Limits]({{< ref "../installation/#resource-limits" >}}) for the per-component values.

### Image Pinning

Pin all base image versions in Dockerfiles. The project uses:
- `node:22-alpine` (not `:latest`)
- `golang:1.25-alpine` (not `:latest`)
- `gcr.io/distroless/static-debian12:nonroot` (specific tag)

## Content Security Policy

Configure CSP headers to prevent XSS and data exfiltration. When using nginx for the frontend:

```nginx
add_header Content-Security-Policy "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none';" always;
```

{{% notice tip %}}
The Google Fonts entries exist for the default typography. For air-gapped or maximally locked-down deployments, self-host the fonts and drop the external `fonts.googleapis.com` / `fonts.gstatic.com` sources from the policy.
{{% /notice %}}

## Supply Chain Security

### Dependency Auditing

- Run `npm audit` regularly and address critical/high findings before merge
- Run `go vet ./...` on both the proxy and agent modules
- The CI pipeline runs Trivy vulnerability scans on all Docker images

### Image Scanning

The CI/CD pipeline scans all three Docker images (dashboard, proxy, agent) with Trivy for CRITICAL and HIGH CVEs before any release. Images are only pushed to the registry if the scan passes.

## Operational Security

### Secret Rotation

- Rotate the `SESSION_SECRET` periodically (this will invalidate all active sessions)
- Rotate OIDC client secrets in coordination with your IDP
- If using per-cluster kubeconfig Secrets, rotate credentials when team members leave

### Audit Logging

- OpenBao provides comprehensive audit logging of all secret access
- Enable Kubernetes audit logging to track API server access
- Monitor proxy logs for unusual access patterns or repeated 403 errors

### Backup and Recovery

- **Always** take an OpenBao Raft snapshot before upgrades (see [Upgrade Guides]({{< ref "../upgrade-guides/" >}}))
- Store snapshots in encrypted, access-controlled cold storage
- Test restore procedures regularly
