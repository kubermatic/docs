+++
title = "Compatibility Matrix"
date = 2024-03-15T00:00:00+01:00
description = "Tested version combinations of KubeLB, KKP, Gateway API, Envoy Gateway, NGINX Ingress, and Kubernetes."
weight = 10
+++

This matrix lists the component versions that Kubermatic tests together. Listed combinations are covered by compatibility testing; versions outside the matrix may work, but Kubermatic does not make compatibility claims for them.

KubeLB supports [ingress-nginx](https://kubernetes.github.io/ingress-nginx/) for Ingress resources and [Envoy Gateway](https://gateway.envoyproxy.io/) for Gateway API resources. Other implementations may work through standard Kubernetes APIs, but they are not part of the tested compatibility matrix.

| KubeLB | Kubermatic Kubernetes Platform | Gateway API | Envoy Gateway | NGINX Ingress | Kubernetes |
|--------|-------------------------------|-------------|---------------|-------------------------|------------|
| v1.5 | v2.29, v2.30, v2.31 | v1.5.x, v1.6.x | v1.8.x | v1.10.0+ | v1.27+ |
| v1.4 | v2.29, v2.30, v2.31 | v1.4.x, v1.5.x | v1.7.x | v1.10.0+ | v1.27+ |
| v1.3   | v2.27, v2.28, v2.29, v2.30               | v1.4.0+      | v1.5.0+       | v1.10.0+                  | v1.27+     |

The Kubernetes version column records the versions covered by testing. KubeLB Helm charts do not enforce a `kubeVersion` constraint.

## Bundled Versions

The matrix lists minor versions. This table lists the exact versions that each KubeLB release installs. Use it to check if a security advisory affects your setup.

| KubeLB | kubelb-addons chart | Envoy Gateway | Gateway API CRDs (management cluster) | Gateway API CRDs (tenant cluster) |
|--------|---------------------|---------------|---------------------------------------|-----------------------------------|
| v1.5.0 to v1.5.2 | v0.5.0 | v1.8.3 | v1.5.1 | v1.6.1 |
| v1.4.0 to v1.4.4 | v0.4.0 | v1.7.2 | v1.4.1 | v1.5.1 |

The `kubelb-addons` chart installs Envoy Gateway and the Gateway API CRDs in the management cluster if you enable the `envoy-gateway` addon. The KubeLB CCM installs the Gateway API CRDs in the tenant cluster if you set `kubelb.installGatewayAPICRDs` to `true`.

`helm upgrade` does not update the CRDs of the addons chart. After an upgrade, apply the new CRDs by hand. See [Upgrade]({{< relref "../installation/upgrade/" >}}).

Each Envoy Gateway version supports its own range of Kubernetes versions and has its own end-of-life date. Before you upgrade Kubernetes or Envoy Gateway in the management cluster, check the [Envoy Gateway compatibility matrix](https://gateway.envoyproxy.io/news/releases/matrix/).

## Support Policy

See the [KubeLB Support Policy]({{< relref "../support-policy/" >}}) for the scope of Enterprise Edition support.
