+++
title = "Interactive Installation (TUI)"
date = 2025-06-28T12:07:15+02:00
weight = 15
+++

`kubermatic-virtualization install` asks for the essentials of a new cluster, one screen at a time. It saves the
answers as `config.yaml` and installs from that file, exactly as `kubermatic-virtualization apply -f config.yaml`
would.

Use it for the first installation. For every later change, and for the settings the installer does not ask for, edit
`config.yaml` and run `apply` with it, as [Declarative Installation]({{< ref "../declarative-installation" >}})
describes.

## Before You Start

You need:

- A Kubermatic Virtualization license and the registry credentials that come with it. Contact
  [sales@kubermatic.com](mailto:sales@kubermatic.com) to get them.
- The machines of the cluster, reachable over SSH from the computer that runs the installer, with a user that is
  `root` or has sudo rights.
- A terminal with at least 80 columns and 24 rows. From 102 columns on, the installer also shows the list of steps.

Export the credentials, then start the installer in the directory where `config.yaml` should go. The installer does
not start without the credentials:

```bash
export KUBEV_USERNAME=<your-username>
export KUBEV_PASSWORD=<your-password>
kubermatic-virtualization install
```

For a site without internet access, start it with `--offline`. It then needs no credentials, and asks for your own
registries and package repository instead. [Offline Installation]({{< ref "../offline-installation" >}}) describes
how to set those up.

## How the Installer Works

![Welcome screen](./assets/0-welcome-page.png)

The welcome screen shows where the images come from, and whether a `config.yaml` is already in the directory. The
installer replaces that file when you install.

On every screen, the help next to the question in focus says what it is for, what happens when you leave it empty,
and gives an example. The line at the bottom lists the keys that work there:

| Key            | What it does                                        |
|----------------|-----------------------------------------------------|
| `↑` `↓`, `tab` | Move between the questions                          |
| `←` `→`        | Choose an option                                    |
| `space`        | Turn an option on or off                            |
| `enter`        | Continue to the next screen                         |
| `d`            | Delete the machine in focus, after asking           |
| `esc`          | Go back to the previous screen. Your answers stay.  |
| `ctrl+c`       | Quit, after asking. Nothing is saved.               |

When you press `enter`, the installer checks the screen with the same validation as `apply`. If `apply` would refuse
an answer, the installer stays on the screen, shows the reason under the question and moves the cursor there.

When a screen has more questions than fit in the terminal, it shows them a page at a time, and a line says how many
questions are before or after the page.

## The Screens

### Choose

What to install. Each choice brings the screens it needs, and the list of steps shows them as you choose.

| Choice        | Options           | What it does                                                                                                                                                                    |
|---------------|-------------------|---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| IP family     | IPv4, IPv4 + IPv6 | IPv4 + IPv6 makes a dual-stack cluster: pods and services get an IPv6 address next to their IPv4 one, and IPv4 stays the primary family. It adds the IPv6 ranges to the Network screen and an IPv6 address to each machine. IPv6 alone is not supported. You cannot change the IP family after the installation. |
| Load balancer | None, MetalLB     | MetalLB gives each service of type `LoadBalancer` an address from a range you choose, and adds the Load balancer screen for that range. With None, those services get no outside address. |
| Storage       | None, Longhorn, Ceph, Longhorn + Ceph | Longhorn, the default CSI driver, keeps the disks of virtual machines on the machines themselves. Ceph, run by Rook, takes empty disks or partitions of the machines, and adds the Storage screen. With both, Ceph's `ceph-block` is the default storage class and Longhorn stays available. With None, bring your own storage class, or provide volumes by hand. |
| Web dashboard | On, off | On installs the web UI and the API server behind it, and adds the Dashboard screen. Off leaves the cluster to `kubectl`. |
| VM import from vSphere | On, off | On installs Forklift, which imports virtual machines from VMware vSphere, and adds copy offload to the Virtual Machines screen. Off installs no Forklift, and no virtual machine can be imported. [VM Migration from vSphere]({{< ref "../../tutorials-howtos/vm-migration" >}}) describes the import. |
| KDP integration | On, off | On connects KubeV to the Kubermatic Developer Platform, and adds the KDP screen. It turns the web dashboard on too, with an OIDC login. Off leaves KubeV on its own. |

{{% notice warning %}}
Longhorn is for evaluation and staging only. Kubermatic does not support it in production, nor guarantee its upkeep,
reliability or speed. Use a supported storage solution in production.
{{% /notice %}}

![Choose screen](./assets/1-choose-page.png)

### Network

How pods, services and virtual machines get addresses.

| Question         | If empty                                 | What to enter                                                                                                                                                                        |
|------------------|------------------------------------------|--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| Network CIDR     | `10.244.0.0/16`                          | The address range for pods, and for virtual machines on the default network. It must not overlap the network of your machines.                                                      |
| DNS servers      | The name servers the machines use        | The name servers that look up names outside of the cluster, separated by commas, such as `8.8.8.8,1.1.1.1`.                                                                          |
| Gateway          | The first address of the network         | The gateway of the network above. It must be an address inside that network.                                                                                                         |
| Service CIDR     | `10.96.0.0/12`                           | The address range for the addresses of services inside the cluster. It must not overlap the network above, nor the network of your machines. The installer fills in `10.96.0.0/12`. |
| Tunnel interface | The interface with the machine's address | The interface of the machines that carries the traffic between them: a name such as `eth0`, names separated by commas, or a regular expression such as `^enp[0-9]+s0$`.              |

You cannot change the network CIDR or the service CIDR after the installation. A machine that uses another interface for
the tunnels can have its own `tunnelInterface` in `config.yaml`.

![Network screen](./assets/2-network-page.png)

With IPv4 + IPv6 chosen, the screen also asks for the IPv6 ranges, after the service CIDR. The installer fills them in
with the defaults of `apply`:

| Question          | If empty                               | What to enter                                                                                                                  |
|-------------------|----------------------------------------|--------------------------------------------------------------------------------------------------------------------------------|
| IPv6 network CIDR | `fd00:10:16::/112`                     | The IPv6 address range for pods, and for virtual machines on the default network. Its prefix must be `/120` or shorter.        |
| IPv6 gateway      | The first address of the IPv6 network  | The gateway of the IPv6 network above, such as `fd00:10:16::1`. It must be an address inside that network.                     |
| IPv6 service CIDR | `fd00:10:96::/112`                     | The IPv6 address range for services. It must not overlap the IPv6 network above, and its prefix must be `/108` or longer.      |

You cannot change the IPv6 ranges after the installation either.

![Network screen of a dual-stack cluster](./assets/2-network-dual-stack-page.png)

### Load Balancer

Addresses for services that must be reachable from outside. This screen shows only when MetalLB is chosen.

| Question      | What to enter                                                                                                                                            |
|---------------|----------------------------------------------------------------------------------------------------------------------------------------------------------|
| Address range | The addresses MetalLB gives to services, as a range such as `192.168.1.100-192.168.1.150` or as a CIDR. They must be free on the network of your machines. |

The setup of MetalLB, its upkeep and its fit for your use case are your responsibility.

![Load balancer screen](./assets/3-lb-page.png)

### Container Registry, Helm Registry and Packages

These screens show only with `--offline`. They say where the images, the Helm charts and the system packages of the
machines come from.

The container registry and the Helm registry ask the same questions:

| Question                   | If empty | What to enter                                                                                            |
|----------------------------|----------|----------------------------------------------------------------------------------------------------------|
| Address                    | Required | Your own registry. Every image, or every chart, comes from there and from nowhere else.                  |
| Username, Password         | No login | Only needed when the registry asks for a login. The password is written to `config.yaml` as plain text.  |
| Allow insecure connections | Off      | Turn it on when the registry uses HTTP, or a certificate it signed itself.                               |

On **Packages**, turn on **Use a package repository** if you run the Kubermatic Virtualization package repository,
and enter its address, such as `http://package-repo.local:8080`. Without it, set up your own package repository on
every machine first.

The installer does not ask for the key fingerprint of the package repository yet. To pin the key, add
`packageRepositoryKeyFingerprint` to `config.yaml` and run `apply`, as
[Offline Installation]({{< ref "../offline-installation" >}}) describes.

### Machines

The machines of the cluster, and where the Kubernetes API is reached. The list shows the role, address and SSH login
of every machine, and its IPv6 address in a dual-stack cluster. Columns that do not fit the terminal are left out from
the right; the form shows them all:

- On a machine, `enter` opens it to edit, and `d` deletes it after asking.
- On **+ Add a machine**, `enter` opens the form for a new machine.
- Under the list, the API endpoint:

| Question     | If empty                | What to enter                                                                                                              |
|--------------|-------------------------|----------------------------------------------------------------------------------------------------------------------------|
| API endpoint | The first control plane | The address or name at which the Kubernetes API is reached. More names, separated by commas, are added to its certificate. |

When the list scrolls, a line says how many machines are above or below it. When you continue without a control plane,
the installer moves to **+ Add a machine** and shows the reason. With an even number of control planes it warns you:
two control planes stop the Kubernetes API when one of them fails, just like a single control plane.

![Machines screen](./assets/4-machines-page.png)

The form asks for one machine. Press `enter` to save it, or `esc` to go back to the list without changes:

| Question     | If empty                                                | What to enter                                                                                                                          |
|--------------|---------------------------------------------------------|----------------------------------------------------------------------------------------------------------------------------------------|
| Address      | Required                                                | The IP address of the machine. No two machines can have the same address.                                                             |
| IPv6 address | Required with IPv4 + IPv6                               | Only asked in a dual-stack cluster. An IPv6 address the machine already has, such as `fd00::11`. It must not be link-local.            |
| Role         | Control plane while the list has none, then worker      | Control planes run Kubernetes itself: use 1, 3 or 5. Workers run your virtual machines.                                               |
| SSH user     | `root`                                                  | The user the installer logs in as. It must be `root` or have sudo rights.                                                              |
| SSH key file | Your SSH agent                                          | The private key of this user, on the computer that runs the installer, such as `/home/me/.ssh/id_ed25519`. It must not have a passphrase. |

A new machine starts with the SSH user and key file of the machine before it. If `apply` would refuse the machine,
such as for an address another machine has, the form stays open with the reason under the field.

![Add a machine](./assets/5-add-machine-page.png)

### Storage

The disks Ceph takes, and the copies of the data it keeps. This screen shows only when Ceph is chosen. It comes after
the machines, as it asks about them.

| Question                | If empty                        | What to enter                                                                                                                                                                                                       |
|-------------------------|---------------------------------|---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| Disks for Ceph          | One filter for every machine    | **One filter for every machine**: each machine matches the filter against the names of its own disks and partitions. **A list per machine**: you name the devices of each machine.                                   |
| Device filter           | Required                        | With one filter. A regular expression for the names of the disks and partitions Ceph takes, such as `^nvme[1-9]n1$`. With Longhorn too, it must not match `sd` names: Longhorn's volumes have them.                 |
| Devices of each machine | The machine stores no Ceph data | With a list per machine. The disks, partitions or LVM volumes of the machine, separated by commas: kernel names such as `sdc` or `nvme1n1p3`, or paths such as `/dev/disk/by-id/wwn-0x5000c500a1b2c3d4`, which stay the same after a reboot. |
| Copies of the data      | The machines that can store data, up to 3 | 1 to 3 copies, each on another machine that can store data. Until you choose, the number follows those machines.                                                                                          |

Ceph formats every disk and partition it takes, unless it holds a file system. Fewer than 3 copies suit test clusters
only: a failed machine can then take data with it. [Ceph Storage]({{< ref "../../tutorials-howtos/ceph-storage" >}})
says how to prepare the disks, and how to run Ceph next to Longhorn.

![Storage screen](./assets/6-storage-page.png)

### Virtual Machines

How virtual machines run, and what a drain of their machine does to them. Every installation has this screen. With
VM import from vSphere on, it also asks about copy offload.

| Question                  | If empty | What to enter                                                                                                                                                                                                                                                                                         |
|---------------------------|----------|-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| KVM on every machine      | Yes      | **Yes** when every machine has hardware virtualization, as `/dev/kvm` shows. **No: emulate** for test labs and nested setups without it: virtual machines then run emulated and much slower, also on machines that have KVM.                                                                          |
| When a machine is drained | Default  | What a running virtual machine does when its machine is drained, as an upgrade does. **LiveMigrate**: it moves to another machine, and the drain waits on one that cannot move. **LiveMigrateIfPossible**: it moves when it can, and stops otherwise. **None**: it stops. **External**: another controller moves it, such as KKP's machine-controller. |
| Copy offload for VM import | Off | Only with VM import from vSphere. The storage array copies the disks of an imported virtual machine itself, instead of the cluster. It needs a SAN-backed source datastore and a matching Trident StorageClass on the same array, as [Platform Feature Gates]({{< ref "../../configuration-guide#platform-feature-gates" >}}) describes. |

**Default** leaves the drain strategy to `apply`, which picks LiveMigrate when virtual machines can run on more than one
machine, and None otherwise. They run on the workers, or on the control planes of a cluster without workers. The help
says which strategy that is for your machines.

Use emulation only on machines without KVM. While it is on, virtual machines started with KVM cannot live-migrate, and
drains, such as those of an upgrade, stall on them. The other KubeVirt settings, such as live-migration tuning, stay in
`config.yaml`: see the [Configuration Guide]({{< ref "../../configuration-guide" >}}).

![Virtual machines screen](./assets/7-virtual-machines-page.png)

### Dashboard

Where users open the web UI, how they log in, and how they reach it. This screen shows only when the web dashboard
is chosen.

| Question      | If empty                                | What to enter                                                                                                                                                                                                                       |
|---------------|-----------------------------------------|-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| Public URL    | The dashboard's address inside the cluster | The address users open the dashboard at, such as `https://kubev.example.com`. After an OIDC login, the browser is sent there. Without it, that address is one inside the cluster, which no browser outside it can open. |
| Login         | Username and password                   | **Username and password**: user `admin` gets a random password, which the installation writes to the file `kubev-basic-auth-credentials` in the current directory. **OIDC provider**: users log in at a provider you run, such as Keycloak, Entra ID or Dex. **None**: anyone who reaches the dashboard is an admin. |
| Reach it by   | kubectl port-forward                    | **kubectl port-forward**: nothing is exposed; forward the service `kubev-dashboard` in the namespace `kubermatic-virtualization`. **A port on every machine**: a `NodePort` service, on a port Kubernetes picks from 30000 to 32767. **A MetalLB address**: only with MetalLB, a `LoadBalancer` service with an address from the MetalLB range. |
| Address       | A free address of the MetalLB range     | Only with a MetalLB address. The address the dashboard gets, such as `10.0.0.201`. It must be in the MetalLB range.                                                                                                                 |

With an OIDC provider, the screen also asks for it:

| Question      | If empty                      | What to enter                                                                                                         |
|---------------|-------------------------------|-----------------------------------------------------------------------------------------------------------------------|
| Issuer URL    | Required                      | The address of your provider, such as `https://dex.example.com`. The browsers and the cluster must both reach it.      |
| Client ID     | `kubev-dashboard`             | The client your provider has for the dashboard. The installer fills in `kubev-dashboard`.                              |
| Client secret | Required                      | The secret of that client. It is masked as you type it, and written to `config.yaml` as plain text.                    |
| Redirect URL  | The public URL, then `/auth/callback` | Where the provider sends the browser after a login. Allow it at the provider.                                  |

Without a login, a dashboard on a port of every machine or on a MetalLB address lets in anyone who reaches it, as an
admin. The screen then asks you to type `yes`, and stays until you do.

To log in with Dex installed by KubeV, configure `idp.dex` and the OIDC login in `config.yaml`, as the
[Configuration Guide]({{< ref "../../configuration-guide#using-oidc-with-the-in-cluster-dex" >}}) describes. The
service port, the replicas and the other dashboard settings stay in `config.yaml` too.

With KDP, the login is always the OIDC provider, so the screen does not ask for it, and the public URL is required:
KDP links to it from every project.

![Dashboard screen](./assets/8-dashboard-page.png)

### KDP

Where KDP runs, and who administers KubeV in it. This screen shows only when the KDP integration is chosen.

| Question           | If empty                                     | What to enter                                                                                                                                                                                       |
|--------------------|----------------------------------------------|-----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| KDP runs           | On this cluster                              | **On this cluster**: the installation puts kcp and the KDP dashboard on this cluster, and registers KubeV in them. **Elsewhere**: KubeV joins a KDP that runs already.                                |
| kcp URL            | Required                                     | Only with KDP elsewhere. The address of the kcp front proxy of that KDP, such as `https://kcp.example.com:8443`, without `/clusters`. It must use https.                                            |
| Admin email        | Required on this cluster, without a group    | The email of the first platform admin of KubeV, as your OIDC provider puts it in the token.                                                                                                         |
| Admin group        | No group                                     | An OIDC group whose members are all platform admins of KubeV.                                                                                                                                       |
| Provider workspace | `root:kubev`                                 | The kcp workspace that holds the API of KubeV, for KDP projects to bind. It must be under `root`, not `root` itself.                                                                                |
| Base domain        | `localhost`, through `kubectl port-forward`  | Only with KDP on this cluster. Users reach the KDP dashboard at `dashboard.<base>` and kcp at `kcp.<base>`. Publish both yourself: the installation adds no ingress.                                |
| Tenant NICs        | Tenants get no underlay subnets              | The NICs of the machines that underlay subnets of KDP tenants may use: names or globs separated by commas, such as `ens[0-9]*,eth1`.                                                                |

With KDP elsewhere, the installation cannot register KubeV in that KDP: it has no login for it. When the installation
is done, the installer prints the command that does it, to run with the kubeconfig of a kcp admin:

```bash
kubermatic-virtualization kdp connect -f config.yaml --kcp-kubeconfig <kubeconfig of a kcp admin>
```

[Same-layer KDP]({{< ref "../../kdp-integration/installation/same-layer" >}}) and
[External KDP]({{< ref "../../kdp-integration/installation/external-kdp" >}}) describe both ways in full. A nested KDP,
your own CA for KDP and the other KDP settings stay in `config.yaml`.

![KDP screen](./assets/9-kdp-page.png)

### Review

The review shows the `config.yaml` the installer will use, and a summary. Use `↑` `↓` to scroll through the file.

`config.yaml` holds only what you answered, in the order of the
[Configuration Guide]({{< ref "../../configuration-guide" >}}). To see every setting with an explanation, run
`kubermatic-virtualization config print --full`.

Under the button, the review shows the warnings of `apply` about settings that work but are risky, such as fewer than
3 copies of the Ceph data. They do not stop the installation.

Press `enter` to save `config.yaml` in the current directory and start the installation. If `apply` would refuse the
file, the installer stays on the review, shows the reason and saves nothing.

![Review screen](./assets/10-review-page.png)

## During and After the Installation

The installer shows its progress in the terminal, and writes the full log to `kubermatic-virtualization.log` in the
temporary directory of the system, such as `/tmp`.

When the installation is done, use the kubeconfig it wrote in the current directory:

```bash
export KUBECONFIG=kubev-cluster-kubeconfig
kubectl get nodes
kubectl get pods --all-namespaces
```

If the installation fails, fix the cause and run `kubermatic-virtualization apply -f config.yaml`. Your answers are
in that file.

## Support

For technical assistance, licensing inquiries, or enterprise support options, contact Kubermatic at
[sales@kubermatic.com](mailto:sales@kubermatic.com).
