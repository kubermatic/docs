+++
title = "Overwriting Image Registries"
date = 2021-12-01T12:00:00+02:00
+++

## Introduction

{{% notice warning %}}
A newer version of this guide based on the ContainerRegistry API is available
[here]({{< ref "../mirror-registries" >}}).
{{% /notice %}}

This guide describes how to overwrite image registries for images deployed by
KubeOne (Kubernetes core components, CNI plugins...). This is useful if don't
have access to the original registries (e.g. you're having an offline setup)
or if you want to workaround Docker Hub pull limits. To accomplish this, this
guide uses the [RegistryConfiguration API][regconfig-api].

## Prerequisites

This guide assumes that:

* You have an image registry up and running
* All your nodes in the cluster can access the image registry
* The image registry allows unauthenticated access (support for providing image registry credentials is planned for KubeOne 1.4)
* If you're using containerd for your cluster, the image registry must support TLS

If you don't have an image registry, you can check out the
[Docker Registry][docker-reg-guide] as a possible solution.

## Mirroring Images with `kubeone mirror-images`

KubeOne provides a built-in command `kubeone mirror-images` to simplify mirroring all required images (Kubernetes core components, CNI plugins, etc.) to your private registry. This command replaces the older `image-loader.sh` script and supports advanced filtering and multi-version mirroring.

### Prerequisites

1. **Registry Setup**: Ensure your registry is accessible by all cluster nodes and supports TLS if using containerd.
2. **Authentication**: The registry must allow unauthenticated access (support for credentials is planned for future releases).
3. **KubeOne CLI**: Use KubeOne v1.5.0 or newer.

### Usage

The `kubeone mirror-images` command pulls, re-tags, and pushes images to your registry. Use the following syntax:

```bash
kubeone mirror-images \
  [--filter base|optional|control-plane] \
  [--kubernetes-versions v1.37.2,v1.36.6] \
  [--provider aws,openstack] \
  [--insecure] \
  [--dry-run] \
  <your-registry>
```

#### Key Flags:
- `--filter`: Select the image group to mirror. Only one value can be given. If omitted, all images are mirrored.
  Kubernetes core components are always included:
  - `base`: Core images (OSM, DNS Cache, Calico, Machine-Controller).
  - `optional`: Add-ons like CCMs and CSI Drivers.
  - `control-plane`: Only Kubernetes core components (kube-apiserver, etcd, etc.).
- `--kubernetes-versions`: Specify versions (comma-separated). If omitted, **all KubeOne-supported versions are mirrored**.
- `--provider`: Mirror cloud provider-specific images (CCM and CSI drivers) only for the given cloud provider(s) (comma-separated).
  Provider-neutral images are always mirrored. Defaults to `none`, which disables filtering and mirrors images for all providers.
  `none` can't be combined with other values. Supported values: `aws`, `azure`, `digitalocean`, `equinixmetal`, `gce`,
  `hetzner`, `kubevirt`, `nutanix`, `openstack`, `vmwareCloudDirector`, `vsphere`.
- `--insecure`: Skip TLS verification for registries with untrusted certificates, and allow registries using HTTP (useful for local/insecure setups).
- `--parallel-image-copy-limit`: Maximum number of images to copy in parallel (default 10).
- `--dry-run`: Only print the source and destination images, without copying them.

### Examples

#### 1. Mirror All Base Images for Specific Versions
```bash
kubeone mirror-images \
  --filter base \
  --kubernetes-versions v1.37.2,v1.36.6 \
  registry.example.com:5000
```

#### 2. Mirror Only Control-Plane Images For All Supported Versions
```bash
kubeone mirror-images \
  --filter control-plane \
  registry.example.com:5000
```

#### 3. Mirror Images Only for Specific Cloud Providers
By default, CCM and CSI images for all supported cloud providers are mirrored.
To mirror only the CCM/CSI images for the cloud provider(s) you use, pass the `--provider` flag:
```bash
kubeone mirror-images \
  --provider aws,azure \
  --kubernetes-versions v1.37.2 \
  registry.example.com:5000
```

### Listing Images with `kubeone config images list`

To inspect which images are going to be used (e.g. when mirroring with your own tooling), use the
`kubeone config images list` command. It supports the same `--filter` and `--provider` flags:

```bash
# List images for the given Kubernetes version, with CCM/CSI images only for AWS
kubeone config images list --kubernetes-version 1.37.2 --provider aws

# List optional images, with CCM/CSI images only for Hetzner and OpenStack
kubeone config images list --filter optional --provider hetzner,openstack
```

### Benefits of `kubeone mirror-images`
- **Simpler Workflow**: No need to manually download or manage scripts.
- **Multi-Version Support**: Mirror images for multiple Kubernetes versions in one command.
- **Granular Control**: Use filters to mirror only the images you need.
- **Automated Retagging**: Handles registry prefixes (e.g., `docker.io` → `registry.example.com`).

## Overriding Image Registries

You can override the image registries by adding the `registryConfiguration`
stanza to your KubeOne configuration file, such as:

```yaml
apiVersion: kubeone.k8c.io/v1beta2
kind: KubeOneCluster
versions:
  kubernetes: 1.37.2
cloudProvider:
  aws: {}
registryConfiguration:
  overwriteRegistry: '127.0.0.1:5000'
  insecureRegistry: false
```

Make sure to replace the `overwriteRegistry` value with the URL of your image
registry. If your image registry doesn't support TLS access, make sure to set
`insecureRegistry` to `true`.

{{% notice warning %}}
As stated in the prerequisites, if you're using containerd, `insecureRegistry`
option is not supported, i.e. your image registry **must** support the TLS
access.
{{% /notice %}}

With this done, you can reconcile your cluster by running `kubeone apply --force-upgrade`.

## Known Issues

Kubeadm uses `<your-registry>/coredns:<tag>` semantics for overriding the CoreDNS image registry from Kubernetes 1.22+ release.

The image loader script that comes with KubeOne has addressed this case. If you're using a custom solution for
preloading images, please make sure to handle this case as appropriate.

## Alternatives

{{% notice warning %}}
We **heavily advise** using the approach described above. This section shows
possible alternatives that should be used **ONLY** in the case when you are
**NOT** able to use the approach described above.
{{% /notice %}}

As an alternative, you can follow the [Using Mirror Registries]({{< ref "../mirror-registries" >}}) guide.

[regconfig-api]: {{< ref "../../references/kubeone-cluster-v1beta2#registryconfiguration" >}}
[docker-reg-guide]: https://docs.docker.com/registry/
[img-loader]: https://github.com/kubermatic/kubeone/blob/main/hack/image-loader.sh
