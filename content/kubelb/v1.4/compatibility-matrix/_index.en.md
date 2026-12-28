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
| v1.4 | v2.30.4 to v2.30.6, v2.31.0 | v1.4.x, v1.5.x | v1.7.x | v1.10.0+ | v1.27+ |
| v1.3   | v2.27, v2.28, v2.29, v2.30               | v1.4.0+      | v1.5.0+       | v1.10.0+                  | v1.27+     |
| v1.2   | v2.27, v2.28, v2.29                | v1.3.0      | v1.3.0+       | v1.10.0+                  | v1.27+     |

For KubeLB v1.4 and later, the Kubermatic Kubernetes Platform column lists the KKP releases that ship that KubeLB version. A KKP release can also appear in the row of an older KubeLB version. In that case, use the row of the newer version.

## Bundled Versions

The matrix lists minor versions. This table lists the exact versions that each KubeLB release bundles. The bundled Envoy Gateway is not always the newest patch release. Compare it with the [Envoy Gateway security advisories](https://github.com/envoyproxy/gateway/security/advisories).

| KubeLB | kubelb-addons chart | Envoy Gateway | Envoy Gateway end of life | Gateway API CRDs (management cluster) | Gateway API CRDs (tenant cluster) |
|--------|---------------------|---------------|---------------------------|---------------------------------------|-----------------------------------|
| v1.4.0 to v1.4.4 | v0.4.0 | v1.7.2 | 2026-08-05 | v1.4.1 | v1.5.1 |

After the end-of-life date, do not expect security fixes for that Envoy Gateway minor version.

The `kubelb-addons` chart installs Envoy Gateway and the Gateway API CRDs in the management cluster if you enable the `envoy-gateway` addon. The KubeLB CCM installs the Gateway API CRDs in the tenant cluster if you set `kubelb.installGatewayAPICRDs` to `true`.

`helm upgrade` does not update the Gateway API, Envoy Gateway and External DNS CRDs. Apply the new CRDs before you run `helm upgrade`. They are in the `crds/` directories of the `gateway-helm` and `external-dns` subcharts of `kubelb-addons`. Use `kubectl apply --server-side --force-conflicts -R -f <directory>`. The `-R` flag is required, because some CRDs are in a subdirectory.

KubeLB also runs the `envoyproxy/gateway` image as a sidecar in its Envoy Proxy pods. Its version can differ from the Envoy Gateway version in the table.

Each Envoy Gateway version supports its own range of Kubernetes versions and has its own end-of-life date. Before you upgrade Kubernetes or Envoy Gateway in the management cluster, check the [Envoy Gateway compatibility matrix](https://gateway.envoyproxy.io/news/releases/matrix/).

## Support Policy

For support policy, please refer to the [KubeLB Support Policy](../support-policy/)
