+++
title = "Dual-Stack (IPv4 + IPv6)"
date = 2026-12-07T00:00:00+00:00
weight = 45
+++

An `AZEdgeRouter` can carry IPv4 and IPv6 for the VPCs it serves, in both transit modes
([`bgp-per-vrf`](../bgp-per-vrf/) and [`evpn`](../evpn/)). Dual-stack is opt-in: a router and
subnets without IPv6 settings behave as before. IPv6-only operation is not supported.

```mermaid
flowchart LR
  subgraph vpc["VPC tenant-a"]
    sub["Dual-stack Subnet<br/>10.53.0.0/24<br/>fd00:53:10::/64"]
  end
  subgraph router["AZEdgeRouter"]
    vrf["VRF tenant-a"]
  end
  fabric["Fabric"]
  sub -- "transit: cidr + cidrV6" --> vrf
  vrf -- "IPv4 and IPv6 routes" --> fabric
```

The dual-stack setting of the [host cluster]({{< ref "../../../../../configuration-guide#dual-stack-ipv4--ipv6" >}})
configures the cluster's pod and service networks. The settings on this page are separate and
configure tenant networks. The nodes that run VMs and router pods need IPv6 enabled in the kernel.

## What to configure

| Where | Setting | Purpose |
|---|---|---|
| tenant `Subnet` | `protocol: Dual` and `IPv4,IPv6` pairs | gives workloads both families, see [Dual-stack subnets](../../vpc-subnets/#dual-stack-subnets) |
| `spec.transitSubnet.cidrV6` | IPv6 pool | the IPv6 transit between each VPC and the router. **Required**: without it a VPC gets no IPv6 transit gateway |
| external and service VLAN subnets | `IPv4,IPv6` pairs | gives the router's external NICs an IPv6 address |
| `perVRFTransit.vpcVLANs[].peers[]` | an IPv6 `ip` entry | IPv6 BGP session to the fabric (`bgp-per-vrf`) |
| `spec.bgpPeers[]` | an IPv6 `ip` entry | IPv6 session for the [virtual-IP plane](../virtual-ip-plane/) |
| `spec.internalPeers.acceptPrefixes` | IPv6 CIDRs | which IPv6 virtual IPs in-VPC speakers may announce |

`transitSubnet.cidrV6` is a separate field and not a comma-separated value of `cidr`. The router
carves one block per VPC from each pool. It must be an IPv6 CIDR and, like `cidr`, must not overlap
other ranges in use, including Kube-OVN's join subnet. The allocated addresses appear in
`status.resolvedAZVPCs[]` as `gatewayIPv6`, `transitIPv6` and `transitIPPoolv6`.

## Example: `bgp-per-vrf`

These are the fields that change compared with the
[`bgp-per-vrf` complete example](../bgp-per-vrf/#complete-example):

```yaml
apiVersion: routing.virtualization.k8c.io/v1alpha1
kind: AZEdgeRouter
metadata:
  name: az-edge-router-region-a
  namespace: edge-frr
spec:
  asn: 65040
  ovnTransitMode: bgp-per-vrf
  perVRFTransit:
    peerASN: 65000
    vpcVLANs:
      - vpc: tenant-a
        nadName: ext-region-a-nad        # a dual-stack VLAN subnet
        localIPs:                        # IPv4, one per replica
          - 10.200.0.10
          - 10.200.0.11
        peers:
          - ip: 10.200.0.254
          - ip: fd00:200::254
  bgpPeers:
    - ip: 10.210.0.253
      asn: 65010
    - ip: fd00:210::253
      asn: 65010
  internalPeers:
    enabled: true
    acceptPrefixes:
      - 172.25.0.0/24
      - fd00:172:25::/64
  transitSubnet:
    subnetName: az-transit-a
    cidr: 172.31.191.0/24
    cidrV6: fd00:31:191::/56
```

{{% notice note %}}
`localIPs` pins only the router's IPv4 addresses. Its IPv6 address on the VLAN is assigned by
Kube-OVN from the VLAN subnet, so don't configure the fabric router with a fixed IPv6 neighbor.
Accept the sessions with a dynamic listen range, for example FRR's
`bgp listen range fd00:200::/64 peer-group <group>`.
{{% /notice %}}

With VPC annotations instead of `vpcVLANs[]`, `peer-ip` and `service-peer-ip` take comma-separated
lists, while `local-ips` stays one address per replica.

## Gateways on the router's VLANs

| Field | IPv6 counterpart | If left empty |
|---|---|---|
| `spec.vlanGateway` | `spec.vlanGatewayV6` | both are read from the gateway of the `spec.vlan` subnet, split by family |
| `spec.serviceVlanGateway` | `spec.serviceVlanGatewayV6` | not derived; set it only if the service peers are off-subnet |

## EVPN modes

Dual-stack subnets are advertised as IPv4 and IPv6 EVPN Type-5 routes, with the operator-managed
[route reflector](../evpn/#route-reflector) or an external one. Add `transitSubnet.cidrV6`; the
VNI and Route Target configuration does not change.

The VXLAN tunnel underlay is IPv4 only. Each router uses the IPv4 address of its external NIC
(`net1`) as its tunnel endpoint, so that NIC needs an IPv4 address and `evpnUnderlayPrefixes` must
cover the IPv4 tunnel endpoint addresses. IPv6 traffic between VPC subnets is carried inside the
IPv4 tunnels. IPv6 egress to the outside is only covered by tests in `bgp-per-vrf` mode.

## Virtual IPs over IPv6

To publish an IPv6 virtual IP, the in-VPC speaker needs an IPv6 address-family session to the
router's IPv6 transit addresses (`status.resolvedAZVPCs[].transitIPPoolv6`), and the VIP must be
covered by an IPv6 entry in the accept-list. The router then installs the IPv6 routes and
policies in the VPC as it does for IPv4. With `internalPeers.bfd`, BFD runs for both families.

## IPv6 egress source addresses

Egress is configured per family; see [Egress control](../egress-control/) for the underlying rules.

| IPv4 | IPv6 |
|---|---|
| `spec.vpcs.list[].egressToSource` | `spec.vpcs.list[].egressToSourceV6` |
| VPC label `virtualization.k8c.io/egress-to-source` | VPC annotation `az-edge-router.virtualization.k8c.io/egress-to-source-v6` |
| `egressToSourceBySubnet` keyed by an IPv4 CIDR | `egressToSourceBySubnet` keyed by an IPv6 CIDR, with IPv6 addresses |

```yaml
spec:
  replicaCount: 2
  vpcs:
    autoDiscovery: false
    list:
      - name: tenant-a
        egressToSourceBySubnet:
          "10.53.2.0/24":
            - "10.202.0.20"
            - "10.202.0.21"
          "fd00:53:12::/64":
            - "fd00:202::20"
            - "fd00:202::21"
```

For a dual-stack subnet, use one key per family, not the comma-separated pair.

{{% notice warning %}}
Use `egressToSourceV6` only with `replicaCount: 1`. Every replica would add the same address, and
all of them would answer neighbor solicitations for it. With more replicas, use
`egressToSourceBySubnet`.
{{% /notice %}}

## Upgrading

The `Subnet`, `UnderlaySubnet` and `AZEdgeRouter` CRDs changed for dual-stack. Update them with the
controller-manager and edge router manager charts before adding IPv6 settings. Existing
single-family subnets stay valid.
