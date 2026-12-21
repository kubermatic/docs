+++
title = "Upgrading to KKP 2.32"
date = 2026-12-21T10:00:00+02:00
weight = 10
+++

{{% notice note %}}
Upgrading to KKP 2.32 is only supported from version 2.31. Do not attempt to upgrade from versions prior to that and apply the upgrade step by step over minor versions instead (e.g. from [2.30 to 2.31]({{< ref "../upgrade-from-2.30-to-2.31/" >}}) and then to 2.32). It is also strongly advised to be on the latest 2.31.x patch release before upgrading to 2.32.
{{% /notice %}}

This guide will walk you through upgrading Kubermatic Kubernetes Platform (KKP) to version 2.32. Please read the full document before proceeding with the upgrade.

## Pre-Upgrade Considerations

{{% notice warning %}}
Please review [known issues]({{< ref "../../../architecture/known-issues/" >}}) before upgrading to understand if any issues might affect you.
{{% /notice %}}

### User Cluster MLA: Loki Upgrade (`loki-distributed` to `loki`)

The Loki of the User Cluster MLA stack (`mla/loki-distributed`) is upgraded from Loki 2.9.x to Loki 3.6.x, the same version that is used by the `logging/loki` chart. The discontinued upstream `loki-distributed` Helm chart is replaced by the upstream `loki` Helm chart, which runs in `Distributed` mode. For background, see [kubermatic/kubermatic#15516](https://github.com/kubermatic/kubermatic/issues/15516).

The chart directory, the chart name, the Helm release name (`loki-distributed`), the namespace (`mla`) and the Service names (`loki-distributed-*`) do not change. Grafana datasources and the log agents in the User Clusters keep working without any change.

This only affects you if you deploy the `usercluster-mla` stack. If you use a custom `values.yaml` for it, you **must** adjust it before running the installer, see [Migrating Your Helm Values](#migrating-your-helm-values).

#### What Happens During the Upgrade

- Stored logs are **not** migrated or rewritten. The existing schema period (`boltdb-shipper`, schema `v11`, starting `2021-02-01`) is kept as it is, so all existing logs stay readable.
- `kubermatic-installer deploy usercluster-mla` migrates the Loki workloads automatically. The new chart uses different Pod selectors, which Kubernetes does not allow to be changed in place, so the installer
  1. writes a backup of the old Loki Deployments and StatefulSets to `backup_loki-distributed_<timestamp>.yaml` in the current directory,
  2. flushes all Loki ingesters, so that no log data is left in memory,
  3. deletes the old Loki Deployments and StatefulSets (the PersistentVolumeClaims and the data in MinIO are kept) and
  4. installs the new chart, which reuses the existing ingester and compactor volumes.
- Log ingestion and log queries are interrupted until the new Pods are ready. Plan for a short maintenance window.
- The installer refuses to run while a top-level `loki-distributed:` key is present in your Helm values file. Without this check your customizations would be ignored silently.

{{% notice note %}}
The installer migration is the only supported upgrade path. If you deploy the MLA charts with other tooling, follow the upstream `loki` chart documentation and make sure the old Loki workloads are removed before the new chart is applied.
{{% /notice %}}

#### Migrating Your Helm Values

The root key of the Loki settings in the `usercluster-mla` Helm values file changes from `loki-distributed:` to `loki:`, and the content now follows the structure of the [upstream `loki` chart](https://github.com/grafana/loki/tree/main/production/helm/loki). If you did not customize Loki, there is nothing to do.

| Old (`loki-distributed:`) | New (`loki:`) |
|---|---|
| `loki-distributed.loki.structuredConfig.<section>` | `loki.loki.<section>`, for example `loki.loki.limits_config` |
| `loki-distributed.loki.structuredConfig.ingester.lifecycler.ring.replication_factor` | `loki.loki.commonConfig.replication_factor` |
| `loki-distributed.<component>.replicas` | `loki.<component>.replicas` (`ingester`, `distributor`, `querier`, `queryFrontend`, `compactor`, `ruler`) |
| `loki-distributed.<component>.resources`, `extraArgs`, `extraEnvFrom`, `podAnnotations`, `nodeSelector`, `tolerations`, `affinity` | Same path under `loki.` |
| `loki-distributed.ingester.persistence.claims` | `loki.ingester.persistence.claims` |
| `loki-distributed.compactor.persistence.claims` | `loki.compactor.persistence.claims` |
| `loki-distributed.querier.persistence.*` | Removed, the querier no longer has a volume |
| `loki-distributed.memcachedChunks.*` | `loki.chunksCache.*` |
| `loki-distributed.memcachedFrontend.*` | `loki.resultsCache.*` |
| `loki-distributed.memcachedIndexQueries.*`, `memcachedIndexWrites.*`, `tableManager.*` | Removed |
| `loki-distributed.gateway.*` | `loki.gateway.*` (disabled by default) |

For example, a values file for a small test cluster changes like this:

```yaml
# before
loki-distributed:
  distributor:
    replicas: 1
  ingester:
    replicas: 1
  loki:
    structuredConfig:
      ingester:
        lifecycler:
          ring:
            replication_factor: 1

# after
loki:
  distributor:
    replicas: 1
  ingester:
    replicas: 1
  loki:
    commonConfig:
      replication_factor: 1
```

{{% notice warning %}}
Helm replaces lists as a whole. When you override `loki.ingester.persistence.claims` or `loki.compactor.persistence.claims`, repeat every field you need, including `accessModes: [ReadWriteOnce]`. Otherwise the StatefulSet is rejected by the Kubernetes API server.

The same applies to `extraArgs` and `extraEnvFrom`. The ingester, querier, compactor, ruler and index-gateway read from MinIO and get their credentials through these two fields in the chart defaults. If you override them for one of these components, repeat the default entries.
{{% /notice %}}

#### Changed Defaults

The configuration that matters for the stored data and for the behavior seen by users is pinned in the chart, so that it does not change with the Loki version. The following differs from before:

| Setting | Before | Now |
|---|---|---|
| `limits_config.max_label_names_per_series` | 30 | 40 |
| `limits_config.max_line_size` | Unlimited | 256 KB (Loki 3 default). Longer log lines are rejected. |
| `limits_config.allow_structured_metadata` | Not available | `false`. Structured metadata requires schema `v13` and is not enabled by this upgrade. |
| `ingester.chunk_encoding` | `snappy` | `snappy` (pinned, Loki 3 defaults to `gzip`) |
| `querier.max_concurrent` | 10 | 10 (pinned, Loki 3 defaults to 4) |
| Memcached | 4 caches with the memcached defaults (64 MB each, no resource requests) | Chunks cache and results cache only, 128 MB and a 50m CPU request each |

If you need other values, override them under `loki.loki.limits_config` in your values file. The chart's memcached memory is `loki.chunksCache.allocatedMemory` and `loki.resultsCache.allocatedMemory` (in MB). The memory request and limit of the Pod are derived from it with a factor of 1.2.

With Loki 3 every new log stream also gets an automatic `service_name` label. Existing queries are not affected.

#### New and Removed Components

- New: `query-scheduler` and `index-gateway`, one replica each. In `Distributed` mode the chart routes queries through the scheduler and reads the `boltdb-shipper` index through the index-gateway, so both are required.
- Removed: `table-manager` and the memcached caches for index queries and index writes.
- The querier is now a Deployment without a volume. The old PersistentVolumeClaim `data-loki-distributed-querier-0` is no longer used and can be deleted after the upgrade.

#### Alerts

The Loki alerts of the `usercluster-mla` Prometheus rules now match the Pod label `app.kubernetes.io/name=loki`. `LokiTableManagerDown`, `LokiMemcachedIndexQueriesDown` and `LokiMemcachedIndexWritesDown` were removed, and `LokiQuerySchedulerDown` and `LokiIndexGatewayDown` were added. If you maintain your own alerts or dashboards that select the Loki Pods by `app.kubernetes.io/name="loki-distributed"`, adjust them.

#### Verifying the Upgrade

After `kubermatic-installer deploy usercluster-mla` finished, check that all Loki Pods are ready:

```bash
$ kubectl -n mla get pods -l app.kubernetes.io/name=loki
```

Then open the Grafana of a project and query logs of a User Cluster for a time range that starts before the upgrade. The logs of the days before the upgrade must be visible.

## Upgrade Procedure

Before starting the upgrade, make sure to read and follow the [Pre-Upgrade Considerations](#pre-upgrade-considerations). Upgrade the KKP installation as described in the [upgrade guide for the previous release]({{< ref "../upgrade-from-2.30-to-2.31/" >}}), using the 2.32 installer and the `KubermaticConfiguration` and `values.yaml` files you adjusted for 2.32.

When you use the User Cluster MLA stack, upgrade it with the `usercluster-mla` stack after migrating your Helm values:

```sh
$ ./kubermatic-installer deploy usercluster-mla --helm-values path/to/usercluster-mla-values.yaml [other options]
```

## Post-Upgrade Considerations

### Deprecations and Removals

Some functionality of KKP has been deprecated or removed with KKP 2.32. You should review the full changelog and adjust any automation or scripts that might be using deprecated fields or features.
