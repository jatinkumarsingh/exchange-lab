#!/usr/bin/env bash
# One-time bootstrap for a fresh Ubuntu 22.04/24.04 VM.
# Installs Docker Engine + Compose plugin, and opens only SSH/80/443 in ufw.
#
# Usage on the VM:
#   sudo ./deploy/bootstrap.sh

set -euo pipefail

if [[ "${EUID}" -ne 0 ]]; then
  echo "Run this script with sudo: sudo $0" >&2
  exit 1
fi

echo "==> Installing base packages"
apt-get update
apt-get install -y ca-certificates curl git ufw

echo "==> Installing Docker Engine + Compose plugin"
if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sh
fi
if ! docker compose version >/dev/null 2>&1; then
  apt-get install -y docker-compose-plugin
fi
systemctl enable --now docker

DOCKER_USER="${SUDO_USER:-}"
if [[ -n "${DOCKER_USER}" && "${DOCKER_USER}" != "root" ]]; then
  usermod -aG docker "${DOCKER_USER}"
  echo "Added ${DOCKER_USER} to the docker group (log out and back in to use docker without sudo)."
fi

echo "==> Configuring firewall"
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw allow 443/udp
ufw --force enable

echo
echo "Docker: $(docker --version)"
echo "Compose: $(docker compose version)"
echo "Bootstrap complete. Continue with DEPLOY.md."
