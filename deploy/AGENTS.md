# Deploy

- The Bash deployment script `aws.sh` uses the AWS CLI: bind the office to loopback, open only SSH in the security group, and reach the office over an SSH tunnel.
- `provision.sh` sets up the EC2 host (`aws.sh` runs it). The [deployment guide](../docs/guide/deployment.md) covers host setup. The host uses UTC; operators set `DROID_OFFICE_CITY` in `/etc/droid-office/env` for sky time.
- Stick to bash and AWS CLI (Terraform, Docker or Compose require a new design).
- Factory cloud machines for this repository are configured by the `droid-office-default` Factory Environment (in Factory or via the Environments API), separate from `deploy/`.
