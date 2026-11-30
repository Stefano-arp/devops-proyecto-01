#!/usr/bin/env bash
set -Eeuo pipefail

ZO_ROOT_USER_EMAIL="${1:-admin@devops.local}"
ZO_ROOT_USER_PASSWORD="${2:-DevOpsO2#2026}"
EC2_HOST_LABEL="${3:-aws-ec2-devops}"

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
repo_obs_dir="$script_dir/../observability"
target_dir="/opt/devops-practica/observability"
data_dir="/opt/devops-practica/openobserve-data"

sudo install -d -m 755 "$target_dir" "$data_dir"
sudo cp "$repo_obs_dir/docker-compose.yml" "$target_dir/docker-compose.yml"
sudo cp "$repo_obs_dir/otel-collector-config.yaml" "$target_dir/otel-collector-config.yaml"
sudo cp "$repo_obs_dir/host-agent.js" "$target_dir/host-agent.js"
sudo cp "$repo_obs_dir/setup-openobserve.sh" "$target_dir/setup-openobserve.sh"
sudo chmod +x "$target_dir/setup-openobserve.sh"

cat <<EOF | sudo tee "$target_dir/.env" >/dev/null
ZO_ROOT_USER_EMAIL=${ZO_ROOT_USER_EMAIL}
ZO_ROOT_USER_PASSWORD=${ZO_ROOT_USER_PASSWORD}
EC2_HOST_LABEL=${EC2_HOST_LABEL}
EOF
sudo chown "$(id -u):$(id -g)" "$target_dir/.env"
chmod 600 "$target_dir/.env"

cd "$target_dir"
docker compose --env-file "$target_dir/.env" pull
docker compose --env-file "$target_dir/.env" up -d

for ((i=0; i<30; i++)); do
  if curl -fsS http://127.0.0.1:5080/healthz >/dev/null 2>&1; then
    break
  fi
  sleep 2
done

OPENOBSERVE_URL="http://127.0.0.1:5080" \
OPENOBSERVE_ORG="default" \
ZO_ROOT_USER_EMAIL="$ZO_ROOT_USER_EMAIL" \
ZO_ROOT_USER_PASSWORD="$ZO_ROOT_USER_PASSWORD" \
bash "$target_dir/setup-openobserve.sh"

echo "OpenObserve activo en puerto 5080"
echo "Usuario: $ZO_ROOT_USER_EMAIL"
