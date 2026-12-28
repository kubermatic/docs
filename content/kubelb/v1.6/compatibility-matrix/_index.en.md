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
| v1.6 | v2.32 (upcoming) | v1.6.x | v1.9.x | v1.10.0+ | v1.27+ |
| v1.5 | v2.30.7+, v2.31.1+ | v1.5.x, v1.6.x | v1.8.x | v1.10.0+ | v1.27+ |
| v1.4 | v2.30.4 to v2.30.6, v2.31.0 | v1.4.x, v1.5.x | v1.7.x | v1.10.0+ | v1.27+ |
| v1.3   | v2.27, v2.28, v2.29, v2.30               | v1.4.0+      | v1.5.0+       | v1.10.0+                  | v1.27+     |
| v1.2   | v2.27, v2.28, v2.29                | v1.3.0      | v1.3.0+       | v1.10.0+                  | v1.27+     |

The Kubernetes version column records the versions covered by testing. KubeLB Helm charts do not enforce a `kubeVersion` constraint.

For KubeLB v1.4 and later, the Kubermatic Kubernetes Platform column lists the KKP releases that ship that KubeLB version. A KKP release can also appear in the row of an older KubeLB version. In that case, use the row of the newer version.

## Bundled Versions

The matrix lists minor versions. This table lists the exact versions that each KubeLB release bundles. The bundled Envoy Gateway is not always the newest patch release. Compare it with the [Envoy Gateway security advisories](https://github.com/envoyproxy/gateway/security/advisories).

| KubeLB | kubelb-addons chart | Envoy Gateway | Envoy Gateway end of life | Gateway API CRDs (management cluster) | Gateway API CRDs (tenant cluster) |
|--------|---------------------|---------------|---------------------------|---------------------------------------|-----------------------------------|
| v1.6.0 | v0.6.0 | v1.9.2 | 2027-02-14 | v1.6.1 | v1.6.1 |
| v1.5.0 to v1.5.2 | v0.5.0 | v1.8.3 | 2026-11-08 | v1.5.1 | v1.6.1 |
| v1.4.0 to v1.4.4 | v0.4.0 | v1.7.2 | 2026-08-05 | v1.4.1 | v1.5.1 |

After the end-of-life date, do not expect security fixes for that Envoy Gateway minor version.

The `kubelb-addons` chart installs Envoy Gateway and the Gateway API CRDs in the management cluster if you enable the `envoy-gateway` addon. The KubeLB CCM installs the Gateway API CRDs in the tenant cluster if you set `kubelb.installGatewayAPICRDs` to `true`.

`helm upgrade` does not update the Gateway API, Envoy Gateway and External DNS CRDs. Apply the new CRDs before you run `helm upgrade`. See [Upgrade]({{< relref "../installation/upgrade/" >}}).

KubeLB also runs the `envoyproxy/gateway` image as a sidecar in its Envoy Proxy pods. Its version can differ from the Envoy Gateway version in the table.

Each Envoy Gateway version supports its own range of Kubernetes versions and has its own end-of-life date. With the `envoy-gateway` addon, KubeLB v1.5 and later need Kubernetes v1.30 or later in the management cluster. Before you upgrade Kubernetes or Envoy Gateway in the management cluster, check the [Envoy Gateway compatibility matrix](https://gateway.envoyproxy.io/news/releases/matrix/).

## Support Policy

See the [KubeLB Support Policy]({{< relref "../support-policy/" >}}) for the scope of Enterprise Edition support.
