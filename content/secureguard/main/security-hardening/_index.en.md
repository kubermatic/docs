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

### Static Admin User

The default Helm deployment provisions a built-in static Dex admin user (`dex.staticAdmin.enabled: true`). By default its email is `admin@secureguard.local` and its **password is randomly auto-generated** (16 characters) and stored in the `<release>-dex-admin` Secret — there is no hardcoded password in the Helm path. Retrieve it with:

```bash
kubectl get secret <release>-dex-admin -n <namespace> -o jsonpath='{.data.password}' | base64 -d
```

{{% notice warning %}}
**Local development and CI only:** the raw dev manifests in the source repository (`k8s/dex.yaml`) hardcode static passwords for `admin@secureguard.local` and `viewer@secureguard.local` (bcrypt hash of `admin`). These credentials exist **solely for kind-based local development and CI** and are **never** used by the Helm chart. Do not deploy the raw dev manifests to any shared or production cluster.
{{% /notice %}}

For any non-local deployment, either set a strong `dex.staticAdmin.password` explicitly, or disable the static admin entirely (`dex.staticAdmin.enabled: false`) and federate to a production IDP (see below).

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

The proxy uses HTTP-only, SameSite=Lax session cookies with 8-hour expiry. For enhanced security:

- Set a strong `SESSION_SECRET` (minimum 32 bytes of cryptographically random data)
- Do not enable "remember me" functionality — this is a secrets dashboard
- Ensure cookies are marked `Secure` (requires HTTPS)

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

The Helm chart includes a NetworkPolicy template that can be enabled via `networkPolicy.enabled: true` in your values file.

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

### Software Bill of Materials (SBOMs)

A software bill of materials (SBOM) is a machine-readable list of the packages and components inside a piece of software. You can feed it into your vulnerability scanners and license tools without having to unpack the artifact yourself.

SBOMs are published for SecureGuard releases made after SBOM support was added (kubermatic/secureguard-ee#797). Earlier releases have no SBOMs, and none will be added to them.

Each release publishes:

- **One SBOM per container image**, in SPDX JSON format, for these images:
  `quay.io/kubermatic/secureguard`, `secureguard-ee`, `secureguard-proxy`, `secureguard-proxy-ee`, `secureguard-agent`, `secureguard-federation`, `secureguard-fedclient` and `secureguard-federation-eso`.
  The SBOM describes the `linux/amd64` variant of the image. It is attached to the image **digest** (not to a tag) as an OCI referrer with the artifact type `application/spdx+json`.
- **One SBOM for the Helm chart**, attached to the GitHub Release as `secureguard-helmchart-vX.Y.Z.sbom.spdx.json` (SPDX 2.3). It lists the sub-charts from `Chart.lock` and the container images referenced in the chart's `values.yaml`, with the release digest for each SecureGuard image.

#### Retrieve an image SBOM

You need the [oras](https://oras.land/) CLI and `jq`. The image repositories are private, so log in with the Quay credentials you use to pull SecureGuard (see [Installation → Prerequisites]({{< ref "../installation/#prerequisites" >}})).

The GitHub Release lists the digest of every image. Copy the digest of the image you want and use it in place of `<digest>`:

```bash
oras login quay.io

REPO=quay.io/kubermatic/secureguard
IMAGE=$REPO@sha256:<digest>

# list the SBOMs attached to the image
oras discover --artifact-type application/spdx+json "$IMAGE"

# download the SBOM into ./sbom
oras pull --output sbom "$REPO@$(oras discover --format json --artifact-type application/spdx+json "$IMAGE" | jq -r '.referrers[0].digest')"
```

For the other images, change `REPO` to the image name and use that image's digest.

#### Retrieve the chart SBOM

Download `secureguard-helmchart-vX.Y.Z.sbom.spdx.json` from the assets of the matching GitHub Release.

{{% notice note %}}
The SBOMs are not signed. They tell you what an artifact contains, but they do not prove who produced it.
{{% /notice %}}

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
