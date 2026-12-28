+++
title = "Placement Policies"
date = 2026-12-28T00:00:00+00:00
weight = 5
+++

A placement policy sets scheduling rules for a group of VMs: keep them on different hosts, keep them
together, or run them only on hosts with certain labels. KubeV writes the rules into every VM the policy
selects, including VMs created later and VMs made with kubectl, GitOps or the migration tools. The
Kubernetes scheduler applies them whenever one of those VMs starts or migrates.

## The two kinds

| Kind | Scope | Written by | Selects |
|---|---|---|---|
| `ClusterPlacementPolicy` | Cluster | Cluster admins | VMs in any namespace |
| `PlacementPolicy` | Namespace | Workspace owners | VMs of its own namespace |

A KubeV role can grant `placementpolicies`. Give it to the people who may update the VMs of the
namespace: writing a policy is like editing the scheduling fields of those VMs.

## Example

Keep the database VMs of a team on NVMe hosts, and never two of them on the same host:

```yaml
apiVersion: virtualization.k8c.io/v1alpha1
kind: ClusterPlacementPolicy
metadata:
  name: shop-databases
spec:
  selector:
    namespaceSelector:
      matchLabels:
        team: shop
    vmSelector:
      matchLabels:
        app: postgres
  placement:
    hosts:
      required:
        matchLabels:
          storage: nvme
    vms:
      rule: Separate
      enforcement: Must
      across: Host
  rebalancing:
    load: Disabled
```

## Fields

| Field | Description |
|---|---|
| `selector` | Which VMs the policy applies to. Every field that is set must match. Without a selector the policy matches no VM; `selector: {}` matches every VM in scope. |
| `selector.namespaceSelector` | Namespaces by label. `ClusterPlacementPolicy` only. |
| `selector.vmSelector` | VMs by the labels of their template, `spec.template.metadata.labels`. |
| `placement.hosts.required` | Host labels the VMs must run on. |
| `placement.hosts.preferred` | Hosts the VMs prefer, each with a `weight` from 1 to 100. |
| `placement.vms.rule` | `Separate` keeps the VMs of the group apart, `Together` keeps them together. |
| `placement.vms.enforcement` | `Should` (default) or `Must`. With `Must`, a VM stays Pending rather than break the rule. |
| `placement.vms.across` | `Host` (default) or `Zone`. `Zone` needs the label `topology.kubernetes.io/zone` on the hosts. |
| `placement.tolerations` | Taints the VMs may run on. |
| `rebalancing.allowed` | `false` keeps [VM rebalancing]({{< ref "../vm-rebalancing" >}}) from moving the VMs. Default `true`. |
| `rebalancing.load` | How readily the VMs are moved to even out CPU load: `Disabled`, `Conservative`, `Moderate` or `Aggressive`. Unset, the VMs follow the cluster's level. See [Load balancing]({{< ref "../vm-rebalancing#load-balancing" >}}). |

When several policies match a VM, all of them apply. `rebalancing.allowed: false` in any of them wins,
and so does the calmest of several `rebalancing.load` levels.

## Running VMs follow a change after a restart

A new or changed rule reaches a running VM at its next restart. The status of the policy shows how many
VMs it matches and how many still run with older rules:

```bash
kubectl get clusterplacementpolicy shop-databases -o jsonpath='{.status}'
```

| Status | Meaning |
|---|---|
| `matchedVMs` | VMs the policy applies to |
| `awaitingRestart` | Matching VMs that still run with older rules |
| `Ready` condition | The current rules are written into every matching VM |
| `Conflict` condition | The host rules of some matching VM match no host, for example a VM pinned to a host that the policy excludes |

## See the rules of a VM

The **Placement** tab on the VM's page in the dashboard shows the policies that apply to the VM, its
rules in plain words with who set each one, whether it needs a restart to follow them, and its
rebalancing setting.

## VMs on underlay subnets

An underlay subnet can be limited to some hosts with a `nodeSelector`. KubeV then adds a required host
rule to the VMs on that subnet by itself, without a policy, so they only start on or migrate to a host
that has the network. The rule goes away when the limit is lifted.

## Before you use `Must`

`Must` rules also apply to live migration, and the running VM counts as a member of its group:

- With as many VMs as hosts, a `Separate` group leaves no free host to migrate to, so a node drain
  waits. The same goes for zones with `across: Zone`.
- A `Together` group on one host cannot be drained.

Prefer `Should`, or keep one host or zone free. KubeV does not check whether there are enough hosts.

Placement rules are not a security or licensing boundary: a VM owner can still change the scheduling of
their own VMs.

In KDP mode, placement policies do not apply to the VMs of KDP projects.
