+++
title = "API Server Proxy for AZ Edge Routers"
date = 2026-11-06T00:00:00+00:00
weight = 5
+++

This guide deploys the in-VPC API server proxy that an AZ edge router needs when its management
VPC is isolated from the node network. It covers the proxy itself, the operator setting that points
the router at it, and the switch on the router. Every step ends with a check.

An AZ edge router runs FRR pods whose `frr-config-watcher` (init container and sidecar) reads the
`AZEdgeRouter` object from the Kubernetes API. The pods attach to a management VPC with `eth0`. That
VPC is usually a custom one with no L2 path to the nodes or to the service network, so the pods
cannot reach the API server and stay in `Init`. The proxy closes the gap: it publishes the
standard `kubernetes` service address inside the management VPC.

```mermaid
flowchart LR
  pod["AZ router pod<br/>eth0 in the management VPC"] -- "10.96.0.1:443" --> slr["SwitchLBRule<br/>VIP inside the VPC"]
  slr --> proxy["proxy pods<br/>eth0: management subnet<br/>net1: ovn-default"]
  proxy -- "TCP pass-through via net1" --> api["kube-apiserver<br/>10.96.0.1:443"]
```

The proxy is a plain TCP pass-through (nginx `stream`), so the API server's own certificate stays
valid for the service address and the router needs no extra trust configuration.

{{% notice note %}}
This page is about the **router's own** access to the API server. Letting the **workloads of a
tenant VPC** reach the API server through the router is a separate, per-VPC switch, see
[AZ Edge Routers]({{< ref "../az-edge-router-admin" >}}). It also needs the proxy from this page.
{{% /notice %}}

## Before you start

- A running KubeV cluster with the edge-router-manager installed. The installer deploys it as the
  Helm release `kubev-edge-router-manager` in the `kubermatic-virtualization` namespace.
- The `AZEdgeRouter` you want to serve, or its planned management VPC and subnet.
- Cluster-admin access with `kubectl` and `helm`.
- In an offline site, the `nginx:1.27-alpine` image in your mirror.

Deploy the proxy **before** you switch the router over, so that its pods find a working path when
they restart.

## Step 1: Collect the addresses

```bash
# the address the router will use, the kubernetes service ClusterIP
kubectl get svc kubernetes -o jsonpath='{.spec.clusterIP}{"\n"}'

# the gateway of the default VPC's subnet; on a dual-stack cluster this prints two
# addresses, use the IPv4 one
kubectl get subnet ovn-default -o jsonpath='{.spec.gateway}{"\n"}'

# the Kube-OVN subnets, to find the management subnet of the router
kubectl get subnets.kubeovn.io | grep <namespace>
```

| Value | Where it comes from | Example |
|---|---|---|
| `<apiserver-ip>` | ClusterIP of the `kubernetes` service | `10.96.0.1` |
| `<default-gw>` | IPv4 gateway of `ovn-default` | `172.16.0.1` |
| `<mgmt-subnet>` | Kube-OVN subnet of the router's management `Subnet`, named `<namespace>-<subnet>-sn` | `vpc-routing-kkp-net-management-sn` |
| `<namespace>` | namespace of the `AZEdgeRouter` | `vpc-routing` |

## Step 2: Deploy the proxy

Apply the attachment, the configuration, the Deployment and the `SwitchLBRule`. Replace the four
values from the table.

```yaml
apiVersion: k8s.cni.cncf.io/v1
kind: NetworkAttachmentDefinition
metadata:
  name: ovn-nad
  namespace: default
spec:
  config: '{
      "cniVersion": "0.3.0",
      "type": "kube-ovn",
      "server_socket": "/run/openvswitch/kube-ovn-daemon.sock",
      "provider": "ovn-nad.default.ovn"
    }'
---
apiVersion: v1
kind: ConfigMap
metadata:
  name: az-apiserver-proxy-config
  namespace: <namespace>
data:
  nginx.conf: |
    worker_processes auto;
    error_log /dev/stderr warn;
    events {}
    stream {
      server {
        listen 443;
        proxy_pass <apiserver-ip>:443;
      }
    }
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: az-apiserver-proxy
  namespace: <namespace>
  labels:
    app: az-apiserver-proxy
spec:
  replicas: 2
  selector:
    matchLabels:
      app: az-apiserver-proxy
  template:
    metadata:
      labels:
        app: az-apiserver-proxy
      annotations:
        # eth0: the management subnet of the router
        ovn.kubernetes.io/logical_switch: <mgmt-subnet>
        # net1: the default VPC, with a route that sends the API server address out of it
        k8s.v1.cni.cncf.io/networks: default/ovn-nad
        ovn-nad.default.ovn.kubernetes.io/logical_switch: ovn-default
        ovn-nad.default.ovn.kubernetes.io/routes: '[{"dst":"<apiserver-ip>/32","gw":"<default-gw>"}]'
    spec:
      affinity:
        podAntiAffinity:
          preferredDuringSchedulingIgnoredDuringExecution:
            - weight: 100
              podAffinityTerm:
                labelSelector:
                  matchLabels:
                    app: az-apiserver-proxy
                topologyKey: kubernetes.io/hostname
      containers:
        - name: nginx
          image: nginx:1.27-alpine
          ports:
            - containerPort: 443
              name: https
          volumeMounts:
            - name: config
              mountPath: /etc/nginx/nginx.conf
              subPath: nginx.conf
              readOnly: true
          readinessProbe:
            exec:
              command: ["sh", "-c", "nc -z 127.0.0.1 443"]
            periodSeconds: 10
          livenessProbe:
            exec:
              command: ["sh", "-c", "nc -z 127.0.0.1 443"]
            periodSeconds: 20
      volumes:
        - name: config
          configMap:
            name: az-apiserver-proxy-config
---
apiVersion: kubeovn.io/v1
kind: SwitchLBRule
metadata:
  name: az-apiserver
spec:
  vip: <apiserver-ip>
  sessionAffinity: None
  namespace: <namespace>
  selector:
    - app:az-apiserver-proxy
  ports:
    - name: https
      port: 443
      targetPort: 443
      protocol: TCP
```

Three details matter:

- **The route on `net1`.** Without it the proxy's default route sends the API server address back
  into the management VPC, where the `SwitchLBRule` answers it, and the connection loops through
  the proxy itself.
- **Exec probes.** The kubelet probes from the node network, which cannot reach a pod IP in an
  isolated VPC. A `tcpSocket` or `httpGet` probe never succeeds, the pods never become ready, and
  the `SwitchLBRule` has no endpoints. An `exec` probe runs inside the pod.
- **The VIP is the ClusterIP of `kubernetes`.** Keep it identical, because the router pods use
  their default in-cluster configuration with this address.

Run one proxy per **management VPC**, not per subnet: Kube-OVN attaches the `SwitchLBRule` to the
VPC's logical router, so every subnet of that VPC reaches the VIP. A platform with two management
VPCs runs two proxies, each with its own `SwitchLBRule`.

Check:

```bash
kubectl -n <namespace> get deploy az-apiserver-proxy          # 2/2 available
kubectl get switch-lb-rules az-apiserver                      # VIP and port 443/TCP
kubectl -n <namespace> get endpoints slr-az-apiserver         # one address per proxy pod
```

## Step 3: Point the operator at the proxy

The operator injects the proxy address into the router pods from its `--internal-api-server-url`
flag. The KubeV installer does not set it, so set the chart value on the existing release. Reuse
the installed chart version:

```bash
helm -n kubermatic-virtualization list              # note the chart version of the release

helm -n kubermatic-virtualization upgrade kubev-edge-router-manager \
  oci://quay.io/kubermatic/helm-charts/edge-router-manager --version <chart-version> \
  --reset-then-reuse-values \
  --set config.operator.internalApiServerURL=https://<apiserver-ip>:443
```

`--reset-then-reuse-values` keeps the values the installer set, such as the image tag. In an
offline site, use the chart in your mirror instead of `quay.io`.

Check:

```bash
kubectl -n kubermatic-virtualization get deploy kubev-edge-router-manager \
  -o jsonpath='{.spec.template.spec.containers[0].args}' | tr ',' '\n' | grep internal-api-server-url
```

{{% notice warning %}}
The installer renders the release values itself. Check that this setting is still there after you
run `apply` again or upgrade KubeV, and set it again if the flag is gone.
{{% /notice %}}

## Step 4: Switch the router over

Set `spec.apiServerViaInternalProxy` on the `AZEdgeRouter`:

```bash
kubectl -n <namespace> patch azedgerouter <router> --type merge \
  -p '{"spec":{"apiServerViaInternalProxy":true}}'
```

The router then keeps the in-cluster service address instead of overriding it with a node IP, and
pins a `/32` route for the proxy address on `eth0`. Both change the pod, so expect the router pods
to restart. Do this for one router at a time on a platform with several.

Leave the field unset when the management VPC does have an L2 path to the nodes.

## Step 5: Verify

```bash
kubectl -n <namespace> get azedgerouter <router>                       # READY True
kubectl -n <namespace> get azedgerouter <router> \
  -o jsonpath='{.status.apiServerProxyVIP}{"\n"}'                      # the proxy address
kubectl -n <namespace> get pods -l app.kubernetes.io/instance=<router> # all Running
```

`status.apiServerProxyVIP` is set only when the operator knows the proxy address and the field is
on. An empty value means Step 3 or Step 4 is missing.

## Troubleshooting

### Router pods stay in `Init`

The init container cannot fetch the `AZEdgeRouter`. Work from the proxy outwards:

1. The proxy Deployment is available and its pods are ready.
2. The `SwitchLBRule` has endpoints (`kubectl -n <namespace> get endpoints slr-<name>`). None means
   the proxy pods are not ready, usually because a probe is not an `exec` probe.
3. `<apiserver-ip>` in the `ConfigMap`, the route and the `SwitchLBRule` is the ClusterIP of the
   `kubernetes` service.
4. `<default-gw>` is the IPv4 gateway of `ovn-default`. A wrong gateway makes the proxy time out
   towards the API server.
5. The operator runs with `--internal-api-server-url` (Step 3).

### Replacing the proxy

Delete the proxy Deployment and wait until its pods are gone before you apply the new one. Pods
that are still terminating keep their addresses, and a router pod that was given the same address
meanwhile cannot start.

### The proxy works, but a tenant VPC cannot reach the API server

The proxy serves the router's management VPC only. Tenant VPCs need the per-VPC switch described in
[AZ Edge Routers]({{< ref "../az-edge-router-admin" >}}).
