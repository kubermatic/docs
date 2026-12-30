+++
title = "Unprovisioning Clusters"
date = 2021-02-10T12:00:00+02:00
weight = 7
+++

{{% notice warning %}}
**Unprovisioning the cluster removes the Kubernetes installation. All worker
nodes, workload, and data will be permanently deleted!**
{{% /notice %}}

The goal of the unprovisioning process is to destroy the cluster. It should
be used only if you don't need the cluster anymore and want to free up the
cloud resources.

## Unprovisioning Kubernetes

You can revert the provision process using the `reset` command, such as:

```bash
kubeone reset --manifest kubeone.yaml -t tf.json
```

By default, this command:

* deletes all `LoadBalancer` Services, so that the cloud provider load balancers
  created for them are removed
* deletes all PersistentVolumeClaims and the Pods that use them. Dynamically
  provisioned volumes are deleted too, unless they have the `Retain` reclaim
  policy
* removes all worker nodes managed by machine-controller (by removing the
  MachineDeployment objects)
* runs `kubeadm reset` on each control plane node and static worker node to
  remove the Kubernetes installation

{{% notice warning %}}
Deleted volumes can't be recovered. Back up all data that you want to keep
before running `kubeone reset`, or keep the volumes by using
`--remove-volumes=false`.
{{% /notice %}}

You can opt out of the first three steps by setting the appropriate flag to
`false`:

| Flag                   | Default | Description                                                             |
| ---------------------- | ------- | ----------------------------------------------------------------------- |
| `--remove-lb-services` | `true`  | Delete all `LoadBalancer` Services                                      |
| `--remove-volumes`     | `true`  | Delete PersistentVolumeClaims and their unretained volumes              |
| `--destroy-workers`    | `true`  | Remove all worker nodes managed by machine-controller                   |

For example, to keep the volumes:

```bash
kubeone reset --manifest kubeone.yaml -t tf.json --remove-volumes=false
```

Resources that you opt out of removing are left at the cloud provider, and you
have to delete them manually once you don't need them anymore.

These three steps require access to the Kubernetes API. If the API is not
reachable, `kubeone reset` fails unless all three flags are set to `false`. With
the [managed control plane][managed-control-plane], you can use
`--destroy-control-plane --force` instead to skip these steps when the API is not
reachable.

Docker and Kubernetes binaries are not removed by the `reset` command.
Optionally, if you want to remove the Kubernetes binaries (`kubeadm`,
`kubelet`, and `kubectl`), you can use the `--remove-binaries` flag:

```bash
kubeone reset --manifest kubeone.yaml -t tf.json --remove-binaries
```

After resetting the cluster, you can destroy the infrastructure.
If you use Terraform, continue to the next section. Otherwise, you'll have to
manually delete resources using your preferred approach (e.g. cloud console).

## Removing Infrastructure Using Terraform

If you use Terraform to manage the infrastructure, you can simply destroy all
resources using the `destroy` command. Terraform will show what resources will
be destroyed and will ask you to confirm your intentions by typing `yes`.

{{% notice note %}}
If you're running cluster on GCP, you will be required to manually remove
Routes created by kube-controller-manager using cloud console before running
`terraform destroy`.
{{% /notice %}}

```bash
terraform destroy
```

[managed-control-plane]: {{< ref "../managed-control-plane" >}}
