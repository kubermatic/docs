+++
title = "Getting Kubermatic Virtualization"
date = 2026-02-24T12:00:00+02:00
weight = 1
+++

## Overview

Kubermatic Virtualization can be obtained using the **Kubermatic EE Downloader**, a dedicated CLI tool that authenticates against Kubermatic's OCI registry and installs the binary for you.

## Supported Platforms

The `kubermatic-virtualization` CLI runs on your workstation and is available for:

| Operating system | Architectures |
|------------------|---------------|
| Linux | amd64, arm64 |
| macOS | amd64 (Intel), arm64 (Apple Silicon) |

The downloader picks the operating system and architecture of the machine it runs on. This choice does not affect the cluster: the nodes run Linux on amd64 either way. On Windows, run the Linux binary in WSL.

macOS and arm64 need `kubermatic-ee-downloader` v1.1.0 or newer (check with `./kubermatic-ee-downloader --version`). Older versions offer Linux amd64 only; run the installation script below again to update.

## Using the Kubermatic Virtualization Downloader

The recommended way to get Kubermatic Virtualization is through the `kubermatic-ee-downloader` CLI tool. It handles authentication, artifact retrieval, and local installation in a single command.

### Getting the Downloader

The fastest way to install `kubermatic-ee-downloader` is to use the installation script:

```bash
curl -sfL https://raw.githubusercontent.com/kubermatic/kubermatic-ee-downloader/main/install.sh | sh
```

The script will download and install the `kubermatic-ee-downloader` binary automatically — no additional setup is required.

### Credentials

The downloader requires a username and password to authenticate against Kubermatic's OCI registry. To obtain your credentials, please contact [sales@kubermatic.com](mailto:sales@kubermatic.com)

It is recommended to store your credentials as environment variables:

```bash
export KUBEV_USERNAME=<your-username>
export KUBEV_PASSWORD=<your-password>
```

### Running the Downloader

You can check what tools and versions provided by the downloader

```bash
./kubermatic-ee-downloader list
TOOL                        VERSIONS                                                 OS                       ARCH           DESCRIPTION
conformance-tester          latest-cli, v0.1.1-cli, v0.1.0-cli, v2.30.0-beta.1-cli   linux, darwin, windows   amd64, arm64   Kubermatic conformance cli
kubermatic-virtualization   v1.3.0, v1.2.1, v1.1.0                                   linux, darwin            amd64, arm64   Kubermatic Virtualization installer
```

Once your credentials are set, run the downloader to retrieve and install the latest release of Kubermatic Virtualization:

```bash
./kubermatic-ee-downloader get kubermatic-virtualization --username $KUBEV_USERNAME --password $KUBEV_PASSWORD
```

The downloader will authenticate, pull the binary for your operating system and architecture from the OCI registry, and save it in the current working directory as `kubermatic-virtualization_<version>-<os>_<arch>`. A successful run on a Linux amd64 machine produces output similar to the following:

```
INFO[2026-11-30T14:23:55+01:00] Downloading tool                              arch=amd64 os=linux output=. registry=quay.io/kubermatic/kubermatic-virtualization-installer tool=kubermatic-virtualization version=v1.3.0
INFO[2026-11-30T14:24:06+01:00] Downloading binary layer                      media_type=application/octet-stream size="138.31 MB"
INFO[2026-11-30T14:24:06+01:00] Download complete                             path=./kubermatic-virtualization_v1.3.0-linux_amd64
```

Rename the binary to `kubermatic-virtualization` and check that it runs:

```bash
mv kubermatic-virtualization_v1.3.0-linux_amd64 kubermatic-virtualization
./kubermatic-virtualization version
```

### Downloading for Another Platform

To get the binary for a different machine, for example a Linux jump host while you work on a Mac, set `--os` and `--arch`:

```bash
./kubermatic-ee-downloader get kubermatic-virtualization --os linux --arch amd64 --username $KUBEV_USERNAME --password $KUBEV_PASSWORD
```

### Downloading a Specific Version

By default, the downloader fetches the latest available release. If you need a specific version, use the `--version` (or `-V`) flag:

```bash
./kubermatic-ee-downloader get kubermatic-virtualization --username $KUBEV_USERNAME --password $KUBEV_PASSWORD --version v1.3.0
```
