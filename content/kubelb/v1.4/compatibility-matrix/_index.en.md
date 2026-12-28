+++
title = "Compatibility Matrix"
date = 2024-03-15T00:00:00+01:00
weight = 35
+++

Currently, we don't have any hard dependencies on certain components and their versions. This matrix is here to reflect any changes in the compatibility matrix of the components we are using.

We are only testing our software with specific versions of the components, we are not enforcing these versions but these are the ones tested. It should work with other versions of Kubernetes, Gateway API, and Envoy Gateway as well, but we can't guarantee it.

**KubeLB support [ingress-nginx](https://kubernetes.github.io/ingress-nginx/) for Ingress resources. [Envoy Gateway](https://gateway.envoyproxy.io/) is supported for Gateway API resources. While other products might work for Ingress and Gateway API resources, we are not testing them and can't guarantee the compatibility.**

| KubeLB | Kubermatic Kubernetes Platform | Gateway API | Envoy Gateway | NGINX Ingress | Kubernetes |
|--------|-------------------------------|-------------|---------------|-------------------------|------------|
| v1.4 | v2.29, v2.30, v2.31 | v1.4.x, v1.5.x | v1.7.x | v1.10.0+ | v1.27+ |
| v1.3   | v2.27, v2.28, v2.29, v2.30               | v1.4.0+      | v1.5.0+       | v1.10.0+                  | v1.27+     |
| v1.2   | v2.27, v2.28, v2.29                | v1.3.0      | v1.3.0+       | v1.10.0+                  | v1.27+     |

## Bundled Versions

The matrix lists minor versions. This table lists the exact versions that each KubeLB release installs. Use it to check if a security advisory affects your setup.

| KubeLB | kubelb-addons chart | Envoy Gateway | Gateway API CRDs (management cluster) | Gateway API CRDs (tenant cluster) |
|--------|---------------------|---------------|---------------------------------------|-----------------------------------|
| v1.4.0 to v1.4.4 | v0.4.0 | v1.7.2 | v1.4.1 | v1.5.1 |

The `kubelb-addons` chart installs Envoy Gateway and the Gateway API CRDs in the management cluster if you enable the `envoy-gateway` addon. The KubeLB CCM installs the Gateway API CRDs in the tenant cluster if you set `kubelb.installGatewayAPICRDs` to `true`.

`helm upgrade` does not update the CRDs of the addons chart. After an upgrade, apply the new CRDs by hand.

Each Envoy Gateway version supports its own range of Kubernetes versions and has its own end-of-life date. Before you upgrade Kubernetes or Envoy Gateway in the management cluster, check the [Envoy Gateway compatibility matrix](https://gateway.envoyproxy.io/news/releases/matrix/).

## Support Policy

For support policy, please refer to the [KubeLB Support Policy](../support-policy/)
