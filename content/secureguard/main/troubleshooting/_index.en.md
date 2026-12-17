+++
title = "Troubleshooting & FAQ"
date = 2026-06-13T09:00:00+02:00
weight = 11
description = "Common operational issues and resolutions for SecureGuard — dashboard access, authentication, OpenBao sealing, ESO sync errors, proxy 403s, and multi-cluster connectivity."
+++

Managing a distributed secret synchronization engine involves dealing with network connectivity, authentication tokens, and vault states. This guide covers common operational issues and how to resolve them.

## General Issues

### Pods Stuck in `ImagePullBackOff`
- **Cause**: SecureGuard's images are served from a private Quay repository. The pull secret is missing, wrong, or not referenced by the chart — `kubectl describe pod` shows `401 Unauthorized`.
- **Resolution**:
  1. Confirm the Secret exists in the release namespace: `kubectl get secret secureguard-pull -n secureguard-system`
  2. Confirm the chart references it — both `imagePullSecrets` and `global.imagePullSecrets` must be set. See [Installation]({{< ref "../installation/#prerequisites" >}}).

### The Dashboard is Inaccessible or Returns 502 Bad Gateway
- **Cause**: The Backend Proxy is not running or cannot reach the upstream Dex/OpenBao instances, OR the ingress path is misconfigured.
- **Resolution**:
  1. Check the proxy logs: `kubectl logs -l app.kubernetes.io/name=secureguard-proxy -n secureguard-system`
  2. Verify Dex is running and reachable by the proxy.
  3. Ensure your Ingress controller is correctly routing traffic to the `secureguard-ui` service.

### Cannot Log In (Authentication Failed)
- **Cause**: Usually a misconfiguration in the OIDC issuer URL or client secrets.
- **Resolution**:
  1. Check Dex logs: `kubectl logs -l app.kubernetes.io/name=dex -n secureguard-system`
  2. Ensure the `redirect_uri` configured in your IDP (GitHub, Google, etc.) exactly matches the Dex callback URL.
  3. Verify that clock drift hasn't caused token validation failures (ensure NTP is synced across nodes).

### Lost or Unknown Static Admin Password
- **Cause**: The Helm chart auto-generates the static admin password — it is never `admin`.
- **Resolution**: Retrieve it from the release Secret:
  ```bash
  kubectl get secret <release>-dex-admin -n secureguard-system \
    -o jsonpath='{.data.password}' | base64 -d && echo
  ```

### Proxy Pod Crash-Loops on Startup (`OIDC_ISSUER_URL is required`)
- **Cause**: Authentication is mandatory — the proxy refuses to start without an OIDC issuer. There is no "auth disabled" mode (the old `AUTH_ENABLED` flag was removed).
- **Resolution**: Set `OIDC_ISSUER_URL` (and the other `OIDC_*` / `SESSION_SECRET` env) on the proxy. With the bundled Dex, this is the in-cluster issuer, e.g. `http://<release>-dex.<namespace>.svc.cluster.local:5556/dex`.

### Logged In, but Everything Shows `403 Forbidden`
- **Cause**: Access is enforced per user — the proxy impersonates the logged-in user, so the request is evaluated against *your* Kubernetes RBAC, not the proxy's. A user with no RBAC bindings can authenticate but is denied every resource.
- **Resolution**:
  1. Bind a Role/ClusterRole to your user's email or an OIDC group — see [User Authorization]({{< ref "../advanced-configuration/#user-authorization-rbac-via-impersonation" >}}) for examples.
  2. Confirm the binding mirrors what the proxy does:
     ```bash
     kubectl auth can-i list externalsecrets.external-secrets.io \
       --namespace <ns> --as <your-email> --as-group <your-group>
     ```
  3. Ensure Dex emits a `groups` claim if you bind to groups (group-based RBAC won't work otherwise).
  4. Verify the proxy's own service account holds the `impersonate` verb on `users`/`groups` (included in the Helm chart's RBAC templates); without it, impersonation itself returns `403`.

## OpenBao Issues

### OpenBao Pods are Running but Not Ready
- **Cause**: OpenBao starts in a sealed state and cannot read or write data until unsealed. With the default Shamir seal, a restarted pod comes back sealed.
- **Resolution**:
  1. Check the vault status:
     ```bash
     kubectl exec -it secureguard-openbao-0 -n secureguard-system -- bao status
     ```
  2. Look for `Sealed: true`.
  3. **With self-initialization (default):** the key shares are in the `<release>-openbao-keys` Secret and the init hook re-unseals every node on the next `helm upgrade`. To re-unseal immediately without an upgrade, either enable the periodic sweep (`openbao.init.unsealCronJob.enabled=true`) or unseal manually with the stored shares:
     ```bash
     # Retrieve the key shares (newline-separated) from the Secret
     kubectl get secret secureguard-openbao-keys -n secureguard-system \
       -o jsonpath='{.data.keys}' | base64 -d
     # Then feed the threshold number of shares to the sealed pod
     kubectl exec -it secureguard-openbao-0 -n secureguard-system -- bao operator unseal <key_1>
     kubectl exec -it secureguard-openbao-0 -n secureguard-system -- bao operator unseal <key_2>
     kubectl exec -it secureguard-openbao-0 -n secureguard-system -- bao operator unseal <key_3>
     ```
  4. **With KMS auto-unseal**, pods unseal themselves on start — a stuck `Sealed: true` points to a KMS connectivity/permission problem; check the pod logs and your cloud KMS access.
  5. Once the threshold is met, the pod will become ready. For restart-resilient production, prefer [KMS auto-unseal]({{< ref "../installation/#automatic-unsealing-with-a-kms-higher-security" >}}).

## ESO Synchronization Issues

When an `ExternalSecret` fails to sync, ESO will update the `status` block of the Custom Resource with detailed condition messages. You can view these directly in the SecureGuard UI or via `kubectl`.

### Error: `SecretStoreNotFound`
- **Cause**: The `ExternalSecret` references a `SecretStore` or `ClusterSecretStore` that does not exist or is in the wrong namespace.
- **Resolution**: Verify the spelling of the `secretStoreRef.name` and the `secretStoreRef.kind` in your `ExternalSecret` manifest.

### Error: `SecretStoreNotReady`
- **Cause**: ESO cannot authenticate against the OpenBao backend defined in the `SecretStore`.
- **Resolution**:
  1. This usually indicates an authentication failure (e.g., the Kubernetes Service Account token used by ESO is rejected by OpenBao).
  2. Check the OpenBao auth logs. Ensure the `kubernetes` auth method is enabled on OpenBao and that the role bound to the ESO service account exists and has the correct policies attached.
  3. Verify TLS certificates. If OpenBao uses a self-signed cert, the `SecretStore` must contain the `caBundle`.

### Error: `SecretSyncedError`
- **Cause**: ESO authenticated successfully, but could not retrieve the specific secret value.
- **Resolution**:
   1. The secret path defined in `data[].remoteRef.key` does not exist in OpenBao.
   2. The OpenBao policy attached to the authentication role does not grant `read` access to that specific path.
   3. Verify the path manually using the OpenBao CLI or UI using the same credentials.

## Proxy Issues

### Error: 403 Forbidden from the Proxy
- **Cause**: The requested Kubernetes API path is not in the proxy's route allowlist.
- **Resolution**:
  1. The proxy only forwards explicitly listed K8s API paths. Check the allowlist in `proxy/internal/proxy/routes.go`.
  2. If you've added a new CRD and need API access, add the corresponding path patterns to `routes.go`.
  3. Common mistake: forgetting to add both list and individual resource paths (e.g., both `/apis/group/version/resources` and `/apis/group/version/namespaces/{ns}/resources/{name}`).

### Proxy Cannot Connect to Kubernetes API
- **Cause**: Invalid or expired kubeconfig, or the cluster is unreachable.
- **Resolution**:
  1. Check proxy logs: `kubectl logs -l app.kubernetes.io/name=secureguard-proxy -n secureguard-system`
  2. Verify the `KUBECONFIG` environment variable points to a valid kubeconfig file.
  3. For in-cluster deployments, ensure the ServiceAccount has the correct RBAC permissions (provisioned by the Helm chart's RBAC templates).

## Multi-Cluster Issues

### Cluster Shows as "Unhealthy" in the Dashboard
- **Cause**: The proxy cannot reach the target cluster's API server.
- **Resolution**:
  1. Verify network connectivity between the management cluster and the target cluster.
  2. Check that the kubeconfig context for the target cluster has valid, non-expired credentials.
  3. Use the health endpoint directly: `curl http://localhost:3001/api/clusters/{id}/health`

### Uploaded Kubeconfig Not Showing Clusters
- **Cause**: The kubeconfig upload succeeded but clusters aren't appearing.
- **Resolution**:
  1. Verify the upload response included the expected cluster names. A cluster is registered under the name entered in Add Cluster, not under its kubeconfig context name.
  2. Check proxy logs for errors during per-cluster Secret creation.
  3. Confirm the per-cluster Secret exists and carries the discovery label: `kubectl get secrets -n secureguard-system -l secureguard.io/cluster-kubeconfig=true`. In-cluster, the proxy watches these Secrets via an informer, so new registrations appear without a pod restart.

### Add Cluster Refuses the Cluster Name or the Kubeconfig
- **Cause**: The cluster name is not a lowercase RFC 1123 label of at most 63 characters, starts with `kind-`, or is already taken. Or the uploaded kubeconfig holds more than one context, while Add Cluster registers one cluster under the name you entered. Step 1 checks the name only against the clusters on the Clusters page. Two taken names pass step 1 and are refused only at upload, with `a cluster named "<name>" already exists`: a registered cluster whose kubeconfig fails to load, which the Clusters page does not list, and the management cluster's ID (`proxy.managementClusterID`) before that cluster is registered.
- **Resolution**:
  1. Choose another name; the error under the name field or the upload error says which rule it breaks. A registered cluster keeps its name even when it is unreachable or its kubeconfig fails to load. A cluster whose kubeconfig fails to load is not on the Clusters page, so it cannot be removed there: check the proxy logs for why it does not load, and to free its name delete its Secret with `kubectl delete secret cluster-kc-<name> -n secureguard-system`. The management cluster's ID stays reserved.
  2. Upload the kubeconfig that the wizard's setup commands write, or reduce yours to the one context of the cluster you are adding (`kubectl config view --minify --flatten --context <context>`).

### Kubeconfig Upload Rejected at Registration
- **Cause**: The proxy replaces the uploaded credential with a short-lived minted token. A credential that cannot provision the remote ServiceAccount (e.g. a narrowly scoped bearer token) is rejected — there is no "store as-is" mode.
- **Resolution**: Upload a kubeconfig whose credential can create ServiceAccounts, ClusterRoles, and bindings on the target cluster (typically cluster-admin, used exactly once). Exec-plugin credentials (EKS/GKE/AKS) are stored unchanged. See [Short-Lived Remote-Cluster Tokens]({{< ref "../advanced-configuration/#short-lived-remote-cluster-tokens" >}}).

## ESODeployment & SG Agent Issues

### ESODeployment Pages Are Empty / Nothing Reconciles
- **Cause**: The SG Agent Controller is **disabled by default** (`sgAgent.enabled: false`).
- **Resolution**: Enable it: `helm upgrade ... --set sgAgent.enabled=true`, then confirm the agent pod is running.

### Install or Upgrade Fails in the ESO Catalog Hook
- **Cause**: The starter ESO version catalog Job (`esoCatalog.enabled`; Enterprise and Enterprise Advanced editions with `sgAgent.enabled=true`) failed after two retries or hit its 5-minute deadline. A failure of this Job fails `helm install` / `helm upgrade`.
- **Resolution**: Read the Job log (kept for 24 hours): `kubectl -n <release-namespace> logs job/<release-fullname>-eso-catalog`. To install without the catalog, set `esoCatalog.enabled=false`. See [ESO Version Catalog]({{< ref "../advanced-configuration/#eso-version-catalog-esoversion-crd" >}}).

### ESO Version Picker Is Empty
- **Cause**: No non-deprecated `ESOVersion` resources exist. The starter catalog is only installed with the Enterprise or Enterprise Advanced edition, `sgAgent.enabled=true`, and `esoCatalog.enabled=true`.
- **Resolution**: Check `kubectl get esoversions`. Enable the starter catalog, or apply your own `ESOVersion` CRs.

### ESODeployment Stuck in `Error` with a `Conflict` Condition
- **Cause**: Two deployments claim the same effective cluster/namespaces (`NamespaceOverlap` or `MultipleClusterScope` are blocking).
- **Resolution**: Inspect the condition (`kubectl describe esodeployment <name>`), then delete or re-scope one of the conflicting deployments. See [Conflict Detection]({{< ref "../advanced-configuration/#conflict-detection" >}}).

### ESODeployment Stuck in `Deploying`
- **Cause**: The agent cannot reach the target cluster, or the ESO version/image cannot be pulled there.
- **Resolution**:
  1. Check the cluster's health on the Clusters page (or `/api/clusters/{id}/health`).
  2. Check agent logs: `kubectl logs -l app.kubernetes.io/component=sg-agent -n secureguard-system`.
  3. On the target cluster, inspect the ESO pods/events in the deployment namespace (image pull errors, RBAC denials).

### ESODeployment Stuck in `Deleting` (`CleanupFailed`)
- **Cause**: Before an ESODeployment is deleted, the SG Agent removes what it installed on the target cluster: the ESO and Reloader Deployments and ServiceAccounts, their RoleBindings, and the `eso-<name>` and `reloader-<name>` ClusterRoles and ClusterRoleBindings. The finalizer `agent.secureguard.io/cleanup` keeps the ESODeployment until that succeeds. If the target cluster cannot be reached, or the agent lacks the rights to delete there, the ESODeployment stays in `Deleting` with a `Cleanup` condition whose reason is `CleanupFailed`, and the agent retries every 10 seconds. The dashboard shows the condition message in a banner on the deployment's detail page.
- **Resolution**:
  1. Read the condition: `kubectl describe esodeployment <name> -n <namespace>`. If the cluster is only down for a while, restore the connection or the agent's rights there; the next retry finishes the deletion.
  2. If the cluster will not come back, delete the ESODeployment without cleanup. Run this against the management cluster (the dashboard banner offers the same command to copy):

     ```bash
     kubectl annotate esodeployment <name> -n <namespace> agent.secureguard.io/skip-cleanup=true
     ```

     On its next pass the agent removes the finalizer and the ESODeployment is deleted. ESO, Reloader and their RBAC objects **stay installed** on the target cluster.
  3. If the cluster comes back later, remove what stayed there yourself. The Deployments and ServiceAccounts are in the namespace of the deleted ESODeployment and carry the labels `app.kubernetes.io/managed-by=sg-agent` and `agent.secureguard.io/esodeployment=<name>`:

     ```bash
     kubectl delete deployment,serviceaccount -n <namespace> -l app.kubernetes.io/managed-by=sg-agent,agent.secureguard.io/esodeployment=<name>
     kubectl delete clusterrolebinding eso-<name> reloader-<name> --ignore-not-found
     kubectl delete clusterrole eso-<name> eso-<name>:leader-election reloader-<name> --ignore-not-found
     ```

     For the RoleBindings, list them with `kubectl get rolebindings -A -l app.kubernetes.io/managed-by=sg-agent,agent.secureguard.io/esodeployment=<name> -o wide` and delete only those whose subject is a ServiceAccount in `<namespace>`: an ESODeployment with the same name in another namespace carries the same labels.
- **The annotation has no effect**:
  - before a failed cleanup has been recorded: the agent acts on it only while the `Cleanup` condition is `False` with reason `CleanupFailed`. It does not check whether the cluster is reachable at that moment.
  - for an ESODeployment without `spec.targetCluster`, or one that targets the auto-registered management cluster. The agent reaches that cluster with its own ServiceAccount, so fix the error in the condition instead. A management cluster that you registered through a kubeconfig Secret counts as a remote cluster.
- **No annotation needed**: when the target cluster has been removed from SecureGuard, its ESODeployments are deleted without cleanup, and what the agent installed there stays. A cluster registered without the SG Agent has nothing to clean up: ESODeployments for it are refused.

### Unexpected Read-Only `eso-ext-*` Deployment Appeared
- **Cause**: Not an error — the agent discovered an ESO installation it doesn't manage and represents it as an external, read-only ESODeployment.
- **Resolution**: Nothing to fix. To bring the installation under SecureGuard management, remove the external install and create a managed ESODeployment.

### SG Agent Badge Shows "Stale"
- **Cause**: The agent's heartbeat for that cluster is older than expected — agent pod down, leader election stuck, or the cluster unreachable.
- **Resolution**:
  1. Check the agent pod and its logs.
  2. Check `kubectl get sgagents` — `lastHeartbeat` shows when the cluster last reported.
  3. Test the cluster connection from the Clusters page.

## Federation Issues

Federation errors are deterministic — the broker returns a distinct status per failure, and `fedclient` maps them to [exit codes]({{< ref "../federation/#cli-reliability-version-retries-exit-codes" >}}).

### `401 Unauthenticated` (fedclient exit code `11`)
- **Cause**: The workload token is invalid, expired, or carries the wrong audience; or the broker doesn't trust the token's issuer.
- **Resolution**:
  1. Verify the token's audience matches the broker's expected audiences (`federation.audiences`, default `secureguard-federation`) and the projected volume's `audience`.
  2. Confirm the issuer is listed under `FederationServer.spec.trustedIssuers` with the correct `issuerURL`.
  3. Off-cluster: a file-based token has no kubelet to rotate it and simply expires — switch to `--token-source=kube`.

### `401` with OIDC Discovery Errors in Broker Logs
- **Cause**: The broker cannot fetch the issuer's OIDC discovery document or JWKS — wrong CA or missing anonymous discovery access.
- **Resolution**:
  1. For private-CA / cluster-API-server issuers, set `trustedIssuers[].caBundle` (for an API server, its `kube-root-ca.crt`).
  2. Grant the issuer cluster's `system:service-account-issuer-discovery` ClusterRole to `system:unauthenticated` so the broker's anonymous discovery requests succeed.

### `403 Forbidden` (exit code `13`)
- **Cause**: Authentication succeeded, but no `FederationAuthorization` allows this identity to read this store/key (deny-by-default).
- **Resolution**: Create or extend a `FederationAuthorization` whose `identity.kubernetes.issuer`/`serviceAccount` match the caller and whose `allow[].store`/`keys` globs cover the requested key.

### `404 Not Found` (exit code `14`)
- **Cause**: The store name in the URL is not in `FederationServer.spec.exposedStores`, or the key doesn't exist in the backing store.
- **Resolution**: Check `exposedStores[].name` spelling and, for the interim resolver, that the backing Kubernetes Secret exists in the `secretStoreRef.namespace`.

### Broker Pod Not Starting
- **Cause**: TLS is mandatory — the broker requires a server certificate Secret.
- **Resolution**: Set `federation.tls.secretName` to an existing TLS Secret; check broker logs for certificate path errors.

## Debugging Tips

- **Event Stream**: Use the Event Stream page in the dashboard to see real-time Kubernetes events across all managed resources.
- **Proxy Debug Logging**: Set the `LOG_LEVEL=debug` environment variable on the proxy for verbose output (structured JSON logs) — see [Proxy Configuration]({{< ref "../advanced-configuration/#environment-variables" >}}). The agent and federation broker have equivalent `logLevel` Helm values. Check pod logs with `kubectl logs`.
- **Sync Error Drawer**: Click on any failed ExternalSecret in the dashboard to open the Sync Error Drawer, which shows detailed error messages and remediation hints.
