+++
title = "OpenBao User Guide"
date = 2026-06-13T09:00:00+02:00
weight = 4
description = "Understand OpenBao — the open-source, production-grade secrets vault bundled with Kubermatic SecureGuard — including secret engines, auth methods, and unsealing, plus how to enable OIDC sign-in and access the OpenBao web UI."
+++

[OpenBao](https://openbao.org/) is the open-source, production-grade secrets management backend at the heart of Kubermatic SecureGuard. It was forked from HashiCorp Vault to provide a completely open, community-driven cryptographic engine.

{{% notice tip %}}
**In plain English:** OpenBao is a high-security vault for your secrets — like a bank vault, but for passwords, API keys, and certificates. Instead of scattering credentials across config files and `.env` files, you store them in one encrypted, audited place and hand out access carefully. Apps don't open the vault themselves; ESO fetches what they need on their behalf (see [ESO Basics]({{< ref "../eso-basics/" >}})).

Unfamiliar with a term below (KV engine, auth method, unsealing)? The [Glossary]({{< ref "../glossary/" >}}) defines each in one line.
{{% /notice %}}

{{% notice note %}}
**OpenBao is optional — it's an opinionated default, not a requirement.** SecureGuard bundles OpenBao so teams **without** an existing vault get a complete stack out of the box. If you already run a secrets backend, you don't need OpenBao at all: SecureGuard manages **ESO**, and ESO works with many providers — AWS Secrets Manager, GCP Secret Manager, Azure Key Vault, HashiCorp Vault, and [others](https://external-secrets.io/latest/introduction/stability-support/). Just point your `SecretStore`/`ClusterSecretStore` resources at your provider and leave the bundled OpenBao off: `openbao.enabled` defaults to `false`, and you install it with `--set openbao.enabled=true`. The rest of this page applies only if you choose to use OpenBao as your backend.
{{% /notice %}}

## What is OpenBao?

OpenBao provides a centralized, highly secure vault for managing sensitive data tightly. It effectively removes secrets from application source code, configuration files, and basic Kubernetes secrets until they are explicitly needed.

## Key Concepts

To effectively operate OpenBao within SecureGuard, you must understand three core concepts:

### 1. Secret Engines
Secret Engines are the components inside OpenBao where data is either stored, generated, or encrypted.
*   **Key/Value (KV)**: This is the most common engine used with SecureGuard. It stores static secrets, structured as JSON objects, at specific hierarchical paths (e.g., `secret/data/database/postgres/password`).
*   **Dynamic Secrets**: OpenBao can dynamically generate credentials for databases (e.g., MySQL, PostgreSQL), cloud providers (AWS, GCP), or message queues (RabbitMQ) on-the-fly when requested, ensuring credentials have a naturally limited Time-To-Live (TTL).
*   **Transit Engine**: Offers "encryption as a service," allowing applications to encrypt or decrypt data without actually storing it in OpenBao.

### 2. Auth Methods
Auth methods represent how users or machines prove their identity to OpenBao.
*   **OIDC (OpenID Connect)**: Dashboard authentication and OpenBao authentication are separate flows. Dashboard users authenticate via Dex (OIDC) to access the UI. Independently, ESO authenticates to OpenBao using Kubernetes Service Account tokens via the `kubernetes` auth method — dashboard users do not authenticate to OpenBao directly. People can also sign in to the OpenBao web UI through Dex; the chart configures that method, but it grants no access by itself (see [Granting Users Access](#granting-users-access)).
*   **Kubernetes Auth**: Used by the External Secrets Operator (ESO). ESO running in your cluster presents a Kubernetes Service Account token to OpenBao. OpenBao verifies the token's validity with the Kubernetes API server before granting access. The chart enables this auth method, but you create the role and policy for ESO yourself: the chart no longer writes an ESO role (`eso-role`) or policy (`eso-read`).

### 3. Audit Devices
Every request to OpenBao, whether it is a read from ESO or a write from a developer, is securely logged. These Audit Devices output JSON-formatted logs directly to stdout, syslog, or a file, which can then be ingested by tools like Elasticsearch or Splunk for compliance and anomaly detection.

## The Role of OpenBao in SecureGuard

Within the SecureGuard ecosystem, OpenBao acts purely as the **Central Vault**.
It handles:
1.  **Encryption**: Ensuring all secrets are encrypted both in transit and at rest using industry-standard encryption (AES-256-GCM for storage, TLS 1.2+ for transit).
2.  **RBAC (Role-Based Access Control)**: Enforcing strict least-privilege policies. You define *who* (which OIDC group or which Kubernetes Service Account) can read *what* paths.
3.  **Multi-Tenancy**: Through its namespace features, OpenBao allows large organizations to isolate teams. "Team A" vault paths are completely invisible to "Team B". For stronger, infrastructure-level isolation, you can instead run one OpenBao instance per tenant — see [Installation → Tenant Isolation]({{< ref "../installation/#tenant-isolation" >}}).

## Understanding Unsealing & High Availability

By default, an OpenBao server starts in a **Sealed** state. It knows where to find the encrypted data, but it does not know how to decrypt it because it lacks the master key. There are three ways to unseal it:

*   **Automated Self-Initialization (SecureGuard default)**: The chart runs `operator init` for you, splits the master key into Shamir key shares, unseals every node, and stores the key shares in the `<fullname>-openbao-keys` Kubernetes Secret ([`<fullname>`]({{< ref "../installation/#gateway-api-instead-of-ingress" >}}) is `<release>-secureguard`, or `<release>` if the release name already contains `secureguard`) — so no manual bootstrap is needed after `helm install`. The one-time root token is revoked immediately after setup and never persisted. **Back up that Secret**: it is the only way to unseal the cluster (or, for break-glass admin, to run `bao operator generate-root`). With this Shamir seal, a restarted pod comes back sealed and is re-unsealed by the unseal CronJob (on by default) or on the next `helm upgrade`.
*   **Manual Unsealing**: Requires multiple operators to independently enter shards of the master key. This is the most controlled but impractical for cloud-native orchestration (e.g., if a pod simply restarts).
*   **KMS Auto-Unseal**: OpenBao is configured with a cloud KMS (AWS KMS, GCP KMS, Azure Key Vault, or Transit). When a pod starts it reaches out to the KMS to decrypt itself — so it survives restarts with **no key shares stored in a Secret**. This is the higher-security production option; see [Installation → Automatic Unsealing with a KMS]({{< ref "../installation/#automatic-unsealing-with-a-kms-higher-security" >}}).

The bundled OpenBao runs as a **3-node cluster with Integrated Raft Storage** by default. Only one node is the "Active" node processing writes, while the others serve as "Standbys". If the active node fails, another node instantly takes over, guaranteeing virtually zero downtime for your secret synchronization. Raft keeps each node's data in its own storage with no external Consul/etcd dependency.


## How the Chart Configures OpenBao

When you install the bundled OpenBao (`openbao.enabled=true`), a post-install/upgrade hook Job configures it on every install and upgrade: it enables the KV v2 engine at `secret/` and the Kubernetes auth method, and, when Dex and `openbao.oidc.enabled` are on, the OIDC auth method with a role named `secureguard` (`openbao.oidc.defaultRole`). The chart writes no policy for people and none for ESO.

The OIDC role grants only OpenBao's built-in **`default`** policy, which allows no access to your secrets. A person who signs in through Dex gets a valid token and can do nothing with it until you grant access (see [Granting Users Access](#granting-users-access)).

An optional **reconcile CronJob** (`openbao.config.reconcile.enabled`, **off by default**; schedule `openbao.config.reconcile.schedule`, default `*/5 * * * *`) repairs missing configuration, for example after OpenBao restarts with empty storage or once the Dex certificate becomes ready. It is **create-only**: before each write it checks whether the object exists and leaves an existing one as it is, so changes you made in OpenBao are not overwritten every few minutes. The hook Job still writes the chart's values on each install and upgrade, so changes to chart-managed objects (the OIDC config and the `secureguard` role) are reset then. Put your own access in your own roles and policies.

{{% notice note %}}
An OpenBao that an earlier chart version configured still has the `secureguard-user` policy, which allowed reading and listing every secret under `secret/`. The chart no longer creates or updates it, and it does not delete it. If nothing of yours uses it, delete it: `bao policy delete secureguard-user`. The `secureguard` OIDC role no longer references it after the first upgrade.
{{% /notice %}}

## Granting Users Access

Because the `secureguard` OIDC role grants only the `default` policy, give people access in one of these ways (use an admin session as in step 2 below):

- **Create your own OIDC role.** Add a role next to the chart's, for example bound to specific emails or to a Dex group with `bound_claims`, and list the policies it should grant in `token_policies`. The `secureguard-admin` role in [Enabling OIDC Authentication](#enabling-oidc-authentication), step 7, is an example of this pattern. People pick the role by typing its name in the **Role** field when they sign in.
- **Attach policies to an identity.** Attach policies to the user's identity entity or to an identity group in OpenBao, and the user receives them in addition to `default` when they sign in.

Do **not** edit `auth/oidc/role/secureguard` to add policies: the config Job rewrites it on every install and upgrade and resets `token_policies` to `default`. Write the policies themselves (for example a read-only policy for the paths a team needs) with `bao policy write`, scoped to the narrowest paths that work.

## Enabling OIDC Authentication

The chart already configures OIDC sign-in when OpenBao and Dex are enabled and Dex is reachable from OpenBao. By default, an unreachable Dex fails the install or upgrade. OIDC is left unconfigured only when you set `openbao.config.reconcile.enabled=true` and keep `openbao.oidc.failOnUnreachable=false`; the reconcile CronJob then retries. This section is for that case, or when you manage OpenBao yourself. It lets people sign in to the OpenBao web UI with their SecureGuard (Dex) login instead of tokens. An administrator with `kubectl` access to the cluster runs these steps once.

The commands below use these placeholders. Replace them with your own values before you run anything:

- <code style="color:#98c379;background:#483b31;font-weight:bold;border-radius:3px;padding:0 2px">&lt;openbao-host&gt;</code> — the OpenBao address, e.g. `openbao.example.com`
- <code style="color:#98c379;background:#483b31;font-weight:bold;border-radius:3px;padding:0 2px">&lt;dex-host&gt;</code> — the SecureGuard/Dex address, e.g. `secureguard.example.com`
- <code style="color:#98c379;background:#483b31;font-weight:bold;border-radius:3px;padding:0 2px">&lt;admin-email&gt;</code> — the email of a user who should get admin access

**How to find these values**

To find `<openbao-host>` and `<dex-host>`, list the ingresses in the SecureGuard namespace:

```bash
kubectl -n secureguard-system get ingress
```

Look at the **HOSTS** column. The host on the OpenBao ingress is `<openbao-host>`, and the host on the SecureGuard ingress (the one that serves `/dex`) is `<dex-host>`. Fill in the placeholders without `https://`.

`<admin-email>` is not looked up from the cluster. It is the email address the person uses when they log in through Dex, for example their company Google account. For the built-in admin account, it is `admin@secureguard.local`.

The commands also assume the default release name `secureguard` and the namespace `secureguard-system`. If you installed SecureGuard under different names, change them to match.

1. **Install the OpenBao CLI**
   This installs the `bao` command-line tool on a Linux (amd64) machine.

   ```bash
   VER=$(curl -s https://api.github.com/repos/openbao/openbao/releases/latest | grep -oP '"tag_name": "v\K[^"]+')
   curl -L -o /tmp/bao.tar.gz "https://github.com/openbao/openbao/releases/download/v${VER}/openbao_${VER}_linux_amd64.tar.gz"
   tar xzf /tmp/bao.tar.gz -C /tmp
   sudo mv /tmp/bao /usr/local/bin/
   bao version
   ```

   You should see a version string printed.

   {{% notice note %}}
   The release file is named `openbao_<version>_...`, not `bao_<version>_...`. If you download it by hand, look for the `openbao_` prefix.
   {{% /notice %}}

2. **Get a temporary admin session**
   This logs you in to OpenBao as an administrator for a short time, using your `kubectl` access to the cluster.

   ```bash
   export BAO_ADDR=https://<openbao-host>
   export BAO_TOKEN=$(bao write -field=token auth/kubernetes/login \
     role=secureguard-admin \
     jwt="$(kubectl -n secureguard-system create token secureguard-openbao-ops --audience=openbao --duration=10m)")
   bao token lookup
   ```

   You should see `admin` in the `policies` line.

   {{% notice tip %}}
   The session expires after about 15 minutes. If a later command says `permission denied`, repeat this step.
   {{% /notice %}}

   {{% notice note %}}
   The role accepts only the `<fullname>-openbao-ops` ServiceAccount with a token whose audience is `openbao`. If the login is refused, the role may still be bound to the proxy account from an older chart version: see [Upgrade Guides]({{< ref "../upgrade-guides/#openbao-admin-role-moves-to-a-dedicated-account" >}}).
   {{% /notice %}}

3. **Check whether OIDC is already enabled**
   This lists the sign-in methods OpenBao already has.

   ```bash
   bao auth list
   ```

   If `oidc/` is in the list, the chart has already configured it: skip to step 5. Otherwise, continue with step 4.

4. **Enable OIDC and connect it to Dex**
   This turns on OIDC sign-in, shows it on the sign-in screen, and points it at your SecureGuard (Dex) login.

   ```bash
   export OIDC_CLIENT_SECRET=$(kubectl -n secureguard-system get secret secureguard-openbao-oidc \
     -o jsonpath='{.data.openbao-oidc-client-secret}' | base64 -d)
   bao auth enable -description="Dex OIDC" oidc
   bao auth tune -listing-visibility=unauth oidc/
   bao write auth/oidc/config \
     oidc_discovery_url="https://<dex-host>/dex" \
     oidc_client_id="openbao" \
     oidc_client_secret="${OIDC_CLIENT_SECRET}" \
     default_role="secureguard"
   ```

   You should see a `Success!` message after each `bao` command.

   {{% notice note %}}
   The command above reads the generated Secret `secureguard-openbao-oidc` (replace the prefix with your release's full name). If you installed with `auth.existingSecret`, no such Secret exists. Read the client secret from the Secret named by `auth.existingSecret` instead, using the key in `auth.existingSecretKeys.openbaoOidcClientSecret` (default `openbao-oidc-client-secret`).
   {{% /notice %}}

5. **Remove the old read-only policy (upgraded installs only)**
   Earlier chart versions wrote a `secureguard-user` policy that let every signed-in user read all secrets under `secret/`. If it exists and nothing of yours uses it, delete it. Skip this step on a fresh install.

   ```bash
   bao policy read secureguard-user
   bao policy delete secureguard-user
   ```

   The first command shows the policy if it exists; if it reports that there is no such policy, there is nothing to remove.

6. **Create the default sign-in role**
   Only needed if you ran step 4 (otherwise the chart already created the role; skip to step 7). This creates the role everyone gets when they sign in. It grants only the `default` policy, the same as the chart's role, so it gives no access to secrets until you [grant it](#granting-users-access).

   ```bash
   bao write auth/oidc/role/secureguard \
     bound_audiences="openbao" \
     allowed_redirect_uris="https://<openbao-host>/ui/vault/auth/oidc/oidc/callback" \
     user_claim="email" \
     oidc_scopes="openid,email,profile" \
     role_type="oidc" \
     token_policies="default" \
     token_ttl="1h"
   ```

   You should see `Success! Data written to: auth/oidc/role/secureguard`.

7. **Create the admin sign-in role**
   This creates a role that gives admin access, but only to the email addresses you list.

   ```bash
   bao write auth/oidc/role/secureguard-admin - <<'EOF'
   {
     "role_type": "oidc",
     "bound_audiences": ["openbao"],
     "allowed_redirect_uris": [
       "https://<openbao-host>/ui/vault/auth/oidc/oidc/callback"
     ],
     "user_claim": "email",
     "oidc_scopes": ["openid", "email", "profile"],
     "bound_claims": {"email": ["<admin-email>"]},
     "token_policies": ["admin"],
     "token_ttl": "1h"
   }
   EOF
   ```

   You should see `Success! Data written to: auth/oidc/role/secureguard-admin`.

   To sign in with `bao login -method=oidc`, also add `"http://localhost:8250/oidc/callback"` to `allowed_redirect_uris` in both roles and to `openbao.oidc.allowedRedirectURIs` in the chart values. The chart does not allow it by default.

   To give more people admin access, add their email to the `email` list under `bound_claims` and run this step again. If you use the demo static Dex admin (`dex.staticAdmin.enabled=true`), add `admin@secureguard.local` to the list as well.

   {{% notice note %}}
   This step must use the JSON form shown above. The `key=value` form used in step 6 does not work here.
   {{% /notice %}}

8. **Check it worked**
   This confirms that OIDC sign-in and the admin role are set up.

   ```bash
   bao auth list
   bao read auth/oidc/role/secureguard-admin
   ```

   You should see `oidc/` in the first list, and the emails you added under `bound_claims`.

9. **End the temporary session**
   This clears the secret from your shell and closes your admin session.

   ```bash
   unset OIDC_CLIENT_SECRET
   bao token revoke -self
   unset BAO_TOKEN
   ```

   You should see `Success! Revoked token (if it existed)`.

{{% notice warning %}}
These settings are stored inside OpenBao. If OpenBao is reinstalled with empty storage, repeat this section.
{{% /notice %}}

## Accessing OpenBao

This section shows how to sign in to the OpenBao web UI. Open `https://<openbao-host>/ui` in your browser, then follow these steps.

1. **Choose the oidc tab**
   On the **Sign in to OpenBao** screen, click the **oidc** tab. Leave **Namespace** as it is.

   ![OpenBao sign-in screen with the oidc tab selected](openbao-signin-oidc-tab.png "The oidc tab on the Sign in to OpenBao screen")

2. **Enter the role and sign in**
   Fill in the **Role** field, then click **Sign in with OIDC Provider**.

   - Leave **Role** blank to sign in with the chart's `secureguard` role. It grants only the `default` policy, so you can sign in but see no secrets until you [grant access](#granting-users-access).
   - Type `secureguard-admin` to get admin access. This only works if your email was added in [Enabling OIDC Authentication](#enabling-oidc-authentication), step 7.

   ![OpenBao sign-in screen with the Sign in with OIDC Provider button](openbao-signin-button.png "The Sign in with OIDC Provider button")

3. **Choose how to log in**
   A **Log in to dex** window opens. Choose one of the options.

   ![Dex login window with the Log in with Email and Log in with Google options](dex-login-methods.png "The Log in to dex window")

   - **Log in with Email** — only available if the demo static admin was enabled (`dex.staticAdmin.enabled=true`; it is off by default). The username is `admin@secureguard.local`. Get the password with:

     ```bash
     kubectl get secret secureguard-dex-admin \
       -n secureguard-system \
       -o jsonpath='{.data.password}' | base64 -d && echo
     ```

   - **Log in with Google** — only shown if your installation has Google sign-in set up. You get admin access only if your email was added in [Enabling OIDC Authentication](#enabling-oidc-authentication), step 7.

4. **You're in**
   The window closes and OpenBao opens.

{{% notice note %}}
If you left **Role** blank, the **Secrets Engines** page can look empty. That is normal: the `secureguard` role grants only the `default` policy. To see everything, sign in again with `secureguard-admin` as the role, or ask an administrator to [grant you access](#granting-users-access).
{{% /notice %}}
