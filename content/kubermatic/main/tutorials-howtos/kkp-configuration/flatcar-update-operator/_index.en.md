+++
title = "Flatcar Update Operator"
date = 2026-12-23T09:00:00+05:00
weight = 150
+++

## Overview

When a user cluster has Flatcar nodes, KKP deploys the
[flatcar-linux-update-operator](https://github.com/flatcar/flatcar-linux-update-operator) and its
update-agent to coordinate node reboots after OS updates.

If you manage Flatcar updates with your own tooling, you can disable them. KKP then removes both from the
affected clusters, and reinstalls them when you enable them again, if the cluster has Flatcar nodes.

## Configuration

The setting `flatcarUpdateOperator.disabled` is available at four levels:

| Level | Field |
|---|---|
| Cluster | `Cluster` `spec.flatcarUpdateOperator` |
| Datacenter | `Seed` `spec.datacenters.<name>.spec.flatcarUpdateOperator` |
| Seed | `Seed` `spec.flatcarUpdateOperator` |
| Global | `KubermaticConfiguration` `spec.userCluster.flatcarUpdateOperator` |

The narrowest level that sets a value wins, in the order shown above. If no level sets a value, the
operator is deployed. An explicit `disabled: false` counts as a value, so it can re-enable the operator for
a single datacenter or cluster when a broader level disables it. See
[FlatcarUpdateOperatorSettings]({{< ref "../../../references/crds/#flatcarupdateoperatorsettings" >}}) for
the field reference.

The setting is evaluated on every reconciliation, so changes to the admin levels also apply to existing
clusters.

### Disable for All Clusters

```yaml
apiVersion: kubermatic.k8c.io/v1
kind: KubermaticConfiguration
metadata:
  name: kubermatic
  namespace: kubermatic
spec:
  userCluster:
    flatcarUpdateOperator:
      disabled: true
```

### Disable for a Seed, Except One Datacenter

```yaml
apiVersion: kubermatic.k8c.io/v1
kind: Seed
metadata:
  name: europe-west
  namespace: kubermatic
spec:
  flatcarUpdateOperator:
    disabled: true
  datacenters:
    hetzner-hel1:
      spec:
        flatcarUpdateOperator:
          disabled: false
```

### Disable for a Single Cluster

```yaml
apiVersion: kubermatic.k8c.io/v1
kind: Cluster
metadata:
  name: my-cluster
spec:
  flatcarUpdateOperator:
    disabled: true
```

## Relation to Other Flatcar Settings

Neither of the following settings controls whether the operator and agent run:

* `spec.updateWindow` on the `Cluster` only sets the maintenance window in which the operator reboots
  nodes.
* `operatingSystemSpec.disableAutoUpdate` in a MachineDeployment stops the Flatcar update engine and
  `locksmithd` on its nodes. The operator and agent still run.

{{% notice warning %}}
Disabling the operator does not stop Flatcar updates. The update engine still installs them, and nodes
where `locksmithd` is running can reboot without coordination. If your own tooling replaces the
nodes, also set `operatingSystemSpec.disableAutoUpdate: true` in the MachineDeployments.
{{% /notice %}}
