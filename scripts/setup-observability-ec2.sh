#!/usr/bin/env bash
set -Eeuo pipefail

if [[ "${USER:-}" == "cloudshell-user" ]]; then
  echo "Error: estas en AWS CloudShell, no en tu instancia EC2. Conectate a tu EC2 por SSH o EC2 Instance Connect." >&2
  exit 1
fi

command -v docker >/dev/null || { echo "Error: docker no esta instalado" >&2; exit 1; }
docker info >/dev/null || { echo "Error: el demonio de docker no responde para este usuario" >&2; exit 1; }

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

docker pull public.ecr.aws/zinclabs/openobserve:latest
docker pull otel/opentelemetry-collector-contrib:latest
docker pull node:22-alpine

docker rm -f openobserve otel-collector host-metrics-agent >/dev/null 2>&1 || true

docker run -d --name openobserve --restart unless-stopped \
  --memory=420m \
  -p 5080:5080 \
  -e ZO_DATA_DIR=/data \
  -e ZO_MEMORY_CACHE_MAX_SIZE=64 \
  -e "ZO_ROOT_USER_EMAIL=$ZO_ROOT_USER_EMAIL" \
  -e "ZO_ROOT_USER_PASSWORD=$ZO_ROOT_USER_PASSWORD" \
  -v "$data_dir:/data" \
  public.ecr.aws/zinclabs/openobserve:latest >/dev/null

for ((i=0; i<30; i++)); do
  if curl -fsS http://127.0.0.1:5080/healthz >/dev/null 2>&1; then
    break
  fi
  sleep 2
done

docker run -d --name otel-collector --restart unless-stopped \
  --memory=160m \
  --network host --pid host \
  -e "ZO_ROOT_USER_EMAIL=$ZO_ROOT_USER_EMAIL" \
  -e "ZO_ROOT_USER_PASSWORD=$ZO_ROOT_USER_PASSWORD" \
  -v "$target_dir/otel-collector-config.yaml:/etc/otelcol-contrib/config.yaml:ro" \
  -v "/:/hostfs:ro" \
  otel/opentelemetry-collector-contrib:latest \
  --config=/etc/otelcol-contrib/config.yaml >/dev/null

docker run -d --name host-metrics-agent --restart unless-stopped \
  --memory=64m \
  --network host --pid host \
  -e OTLP_METRICS_URL=http://127.0.0.1:4318/v1/metrics \
  -e "HOST_NAME=$EC2_HOST_LABEL" \
  -e INTERVAL_MS=10000 \
  -v "$target_dir/host-agent.js:/agent/host-agent.js:ro" \
  -v "/proc:/host/proc:ro" \
  -v "/sys:/host/sys:ro" \
  node:22-alpine \
  node /agent/host-agent.js >/dev/null

OPENOBSERVE_URL="http://127.0.0.1:5080" \
OPENOBSERVE_ORG="default" \
ZO_ROOT_USER_EMAIL="$ZO_ROOT_USER_EMAIL" \
ZO_ROOT_USER_PASSWORD="$ZO_ROOT_USER_PASSWORD" \
bash "$target_dir/setup-openobserve.sh"

echo "OpenObserve activo en puerto 5080"
echo "Usuario: $ZO_ROOT_USER_EMAIL"
docker ps --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}"
