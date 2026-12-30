+++
title = "Production Recommendations"
date = 2021-02-10T12:00:00+02:00
weight = 1
+++

## AWS

### ami

{{% notice warning %}}
It's very important to set this Terraform variable to avoid future Terraform attempts to recreate your control plane
instance.
{{% /notice %}}

By default, the example Terraform configs use the latest available AMI. Once a newer AMI is released, the next
`terraform apply` replaces all instances that use the old one, including the control plane.

This can be set **after** initial `terraform apply`, and you can find the AMI used by your control plane instances in your
Terraform state by using:

```bash
terraform state show 'aws_instance.control_plane[0]'
```

Example output:
```terraform
# aws_instance.control_plane[0]:
resource "aws_instance" "control_plane" {
    ami                   = "ami-00f6fb16625871821"
    ...
```

This example AMI ID is `"ami-00f6fb16625871821"`, in your case it may be different.

In the terraform.tfvars file:
```terraform
ami = "ami-00f6fb16625871821"
```

Run `terraform plan` afterwards to confirm that no instances are going to be replaced.

### internal_api_lb

In order to hide your Kubernetes API endpoint from the external world, it's recommended to use `internal_api_lb` which
will cause ELB to be created in "internal" mode (accessible only from inside of your VPC).

```terraform
internal_api_lb = true
```

In order to access your cluster later from outside, there is built-in HTTPS proxy tunnel in KubeOne.

```bash
kubeone proxy -t .
```

Now having this, point your kubectl to this proxy:
```bash
export HTTPS_PROXY=http://127.0.0.1:8888
kubectl get nodes
```

### Resulted terraform.tfvars
The resulting `terraform.tfvars` will now include the following variables:

```terraform
cluster_name    = "my-cool-cluster"
ami             = "ami-00f6fb16625871821"
internal_api_lb = true
```
