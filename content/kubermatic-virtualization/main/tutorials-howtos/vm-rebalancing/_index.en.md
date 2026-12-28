+++
title = "VM Rebalancing"
date = 2026-12-08T00:00:00+00:00
weight = 5
+++

VM rebalancing moves VMs back into line with their spreading rules. With it enabled, KubeV runs the
<a href="https://github.com/kubernetes-sigs/descheduler" target="_blank" rel="noopener noreferrer">Kubernetes descheduler</a>,
which finds VMs that break a spreading rule and live-migrates them. The Kubernetes scheduler picks the
new host, so a VM lands where the rule holds again. It can also even out the CPU load of the hosts. It is
off by default.

## Why VMs end up on the same host

A spreading rule such as "no two VMs of this group on the same host" is only applied when a VM is
placed. Drain a host for an upgrade or a reboot and its VMs move to the other hosts; once the host is
back, nothing moves them back. After every host had its turn, VMs that should be apart can share one
host, and a single hardware failure takes all of them down.

KKP is a common case. The KKP machine-controller gives the VMs of each MachineDeployment a soft
spread rule on `kubernetes.io/hostname` (`maxSkew: 1`, `whenUnsatisfiable: ScheduleAnyway`). After a
round of host maintenance, the control plane or worker VMs of a user cluster, or of a KubeLB cluster,
can end up on one host. Rebalancing spreads them out again.

## How it works

Every 5 minutes the descheduler looks for VMs that break:

- a topology spread constraint of the VM, soft (`ScheduleAnyway`) or hard (`DoNotSchedule`);
- a required pod anti-affinity rule (`requiredDuringSchedulingIgnoredDuringExecution`).

It evicts the pod of such a VM, KubeVirt turns the eviction into a live migration, and the scheduler
places the VM on a host that fits its rules. The descheduler waits for the migration to finish.

To keep the cluster calm, per 5-minute cycle:

- at most one VM leaves a host, and at most two VMs move in the whole cluster;
- a VM that started or moved less than an hour ago is left alone;
- a VM that no other host can take, for example one pinned to its host, is skipped.

It does not repair preferred (soft) anti-affinity, node affinity, or anything other than the two kinds
of rule above.

With static workers, only the workers are looked at: VMs do not run on the control plane nodes then.

## Load balancing

The scheduler places a VM by the CPU it requests, not by the CPU it uses, so one host can be busy while
another is idle. Set a load level to even that out:

```yaml
rebalancing:
  enabled: true
  load: Moderate
```

| Level | A host is idle below | A host is busy above |
|---|---|---|
| `Disabled` (default) | - | - |
| `Conservative` | 20% CPU | 70% CPU |
| `Moderate` | 30% CPU | 50% CPU |
| `Aggressive` | 40% CPU | 50% CPU |

VMs move only while at least one host is busy **and** at least one is idle. The limits above apply here
too, and broken spreading rules are repaired first.

Good to know:

- VMs are picked by priority, not by how much CPU they use, so an idle VM can move first.
- The scheduler picks the new host by CPU requests. That is usually the idle host, but not always.
- When a worker reports no metrics, load balancing skips the cycle. Spreading rules are still repaired.
- Only CPU is looked at. The memory of a VM, as the host sees it, rarely goes down again, so balancing on
  it would mostly cause migrations without a benefit.

{{% notice warning %}}
VMs that the KKP machine-controller created are replaced, not live-migrated. With a load level, a user
cluster node can be replaced because of load. Give those VMs the level `Disabled` with a placement policy
to prevent that.
{{% /notice %}}

### A level for a group of VMs

A [placement policy]({{< ref "../placement-policies" >}}) can give its VMs another level than the
cluster's, for example `Disabled` for databases and `Aggressive` for CI runners:

```yaml
apiVersion: virtualization.k8c.io/v1alpha1
kind: PlacementPolicy
metadata:
  name: ci-runners
  namespace: ci
spec:
  selector:
    vmSelector:
      matchLabels:
        app: runner
  rebalancing:
    load: Aggressive
```

A running VM follows a new level after its next restart. Group levels need `rebalancing.enabled: true`,
and work with `load: Disabled` for the cluster too.

## Requirements

- VMs must be able to run on more than one node: at least two static workers, or two control plane
  nodes on a cluster without static workers.
- The cluster-wide eviction strategy, [`kubevirt.evictionStrategy`]({{< ref "../../configuration-guide#node-drains" >}}),
  must be unset, `LiveMigrate` or `External`. `None` and `LiveMigrateIfPossible` are refused: under
  them an eviction can shut down a VM instead of moving it. `apply` also checks the KubeVirt CR, so a
  strategy set there by hand is refused too.

## Enable it

Add the `rebalancing` section to the cluster configuration and run `kubermatic-virtualization apply`:

```yaml
rebalancing:
  enabled: true
  dryRun: true
```

With `dryRun: true` the descheduler only logs the VMs it would move. Check what it would do first:

```bash
kubectl -n kube-system logs deployment/descheduler
```

When that looks right, set `dryRun: false` and run `apply` again.

`apply` installs the descheduler as the `descheduler` Deployment in `kube-system`, and a Kyverno
policy, `kubev-vm-rebalancing`, that marks the VMs it may move.

To turn rebalancing off, set `enabled: false` and run `apply`. The descheduler and the policy are
removed. The labels already on VMs stay and have no effect.

## Which VMs can move

The descheduler only moves VMs labelled `virtualization.k8c.io/rebalance: "true"`. The Kyverno policy
sets the label on the VM template (`spec.template.metadata.labels`) from the VM's own eviction
strategy, whenever a VM is created or changed:

| VM's `spec.template.spec.evictionStrategy` | Label |
|---|---|
| unset, `LiveMigrate` or `External` | `"true"`, unless the label is already set |
| `None` or `LiveMigrateIfPossible` | `"false"`, always |

KubeVirt copies the label to the VM's pod when the VM starts. So:

- a VM created after rebalancing was enabled can be moved from its first start;
- a VM that already existed gets the label when it is stopped and started again. A restart does not
  change the VM object, so it does not add the label.

| VM | What happens |
|---|---|
| Live-migratable, strategy `LiveMigrate` or unset | Live-migrates to a host that fixes the rule |
| Strategy `LiveMigrate`, but cannot live-migrate (for example a ReadWriteOnce disk or a GPU) | KubeVirt refuses the eviction, the descheduler records an event and moves on. The VM keeps running |
| Pinned to its host | Skipped |
| Strategy `None` or `LiveMigrateIfPossible` | Never moved |
| KKP machine-controller VM (strategy `External`) | KKP replaces the Machine, and the new VM is created on another host |
| Existed before rebalancing was enabled | Not moved until it is stopped and started again |

### Keep a VM where it is

Set the label to `"false"` on the VM template. The policy keeps a value that is already there:

```bash
kubectl -n <namespace> patch vm <name> --type merge \
  -p '{"spec":{"template":{"metadata":{"labels":{"virtualization.k8c.io/rebalance":"false"}}}}}'
```

The pod still carries the old label until the VM is next stopped and started.

To keep a group of VMs where they are, use a [placement policy]({{< ref "../placement-policies" >}}) with
`rebalancing.allowed: false`.

## Upgrades and maintenance

An upgrade with `kubermatic-virtualization apply` drains the nodes one after another. To the
descheduler, every drain looks like an imbalance: it would start migrations of its own on top of
the drain's, which share KubeVirt's migration limits and slow the drain down, and move VMs onto a
node that was just upgraded, right before the next node is drained. So `apply` scales the
descheduler to 0 replicas before the first drain, and back to 1 at the end of the run, once the
platform components are upgraded too. During the drains:

```bash
kubectl -n kube-system get deployment descheduler
```

shows `0/0`. If the upgrade fails, `apply` says so, and rebalancing stays paused until the next
successful `apply`.

A manual `kubectl drain` does not pause rebalancing. The drained node is cordoned, so no VM is
moved onto it, but VMs can still move between the other nodes while you work.

## Monitoring

The descheduler serves metrics over HTTPS on port 10258 of its Service in `kube-system`. With the
`observability` section set, KubeV's OpenTelemetry Collector gathers them.

The descheduler does not count the VMs it moved, because KubeVirt finishes the migration later. Use
KubeVirt's own metric for that; it also counts the migrations of node drains and of users.

| Metric | Meaning |
|---|---|
| `descheduler_pods_evicted_total{result="error"}` | Moves that KubeVirt refused, for example because the VM cannot live-migrate |
| `descheduler_pods_evicted_total{result="success"}` | With `dryRun`, moves it would have made |
| `descheduler_loop_duration_seconds_count` | Goes up by one every cycle |
| `kubevirt_vmi_migration_phase_transition_time_from_creation_seconds_count` | Migrations that reached a `phase`, such as `Succeeded` or `Failed` |

Alert expressions to start from; adjust the limits to your cluster:

```promql
# Moves keep being refused
sum by (namespace, strategy) (increase(descheduler_pods_evicted_total{result="error"}[1h])) > 5

# Migrations keep failing
sum(increase(kubevirt_vmi_migration_phase_transition_time_from_creation_seconds_count{phase="Failed"}[1h])) > 3

# More migrations than usual
sum(increase(kubevirt_vmi_migration_phase_transition_time_from_creation_seconds_count{phase="Succeeded"}[1h])) > 12

# The descheduler is gone (expected while an upgrade drains nodes)
absent(descheduler_build_info)
```

## Spreading rules for KKP and KubeLB VMs

Rebalancing repairs the rules VMs already have; it does not add any. Add rules with a
[placement policy]({{< ref "../placement-policies" >}}), or with the spread setting of a VM pool. Keep the machine-controller's
default soft spread on `kubernetes.io/hostname` for the MachineDeployments of KKP and KubeLB
clusters, or set your own in the MachineDeployment's `cloudProviderSpec.topologySpreadConstraints`.
Prefer `ScheduleAnyway`: a VM is still created when the hosts are short, and rebalancing spreads it
out once they are back. With `DoNotSchedule`, a VM stays Pending when no host fits, and a drain can
get stuck when there are as many VMs as hosts.

## Compared to vSphere DRS

| DRS | KubeV |
|---|---|
| VM and host rules | [Placement policies]({{< ref "../placement-policies" >}}) |
| Rule repair | `rebalancing.enabled` |
| Migration threshold | `rebalancing.load`, for the cluster or per policy. CPU only, no memory |
| Manual mode | `dryRun: true` logs the moves it would make |
| Initial placement by load | Not available: the scheduler places by CPU and memory requests |
