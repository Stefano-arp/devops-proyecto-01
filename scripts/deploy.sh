#!/usr/bin/env bash
set -Eeuo pipefail
set +x
umask 077

IFS= read -r docker_user
IFS= read -r docker_token
IFS= read -r image_sha
[[ "$docker_user" =~ ^[a-z0-9_][a-z0-9_.-]*$ && "$image_sha" =~ ^[a-f0-9]{40}$ && -n "$docker_token" ]] || {
    echo 'Invalid deployment input' >&2
    exit 1
}

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
if [[ -f "$script_dir/devops-practica.conf" ]]; then
    source_dir="$script_dir"
else
    source_dir="$script_dir/../nginx"
fi
for file in devops-practica.conf blue.conf green.conf; do
    [[ -f "$source_dir/$file" ]] || { echo "Missing nginx/$file" >&2; exit 1; }
done

root=/opt/devops-practica
nginx_dir="$root/nginx"
data_dir="$root/data"
secret_file="$root/.jwt_secret"
site_conf=/etc/nginx/conf.d/devops-practica.conf
active_link="$nginx_dir/active.conf"
image="$docker_user/devops-practica:$image_sha"
previous=''
new_container=''
new_started=0
new_attempted=0
switched=0
installed_config=0
staging_link="$nginx_dir/.active-$$-$RANDOM.conf"
docker_config=''

swap_link() {
    sudo -n ln -s -- "$1" "$staging_link"
    sudo -n mv -Tf -- "$staging_link" "$active_link"
}

cleanup() {
    local status=$?
    local rollback_ok=1
    trap - EXIT
    set +e
    if (( status != 0 )); then
        if (( switched )) && [[ -n "$previous" ]]; then
            echo 'Deployment failed: restoring the previous nginx upstream' >&2
            sudo -n rm -f -- "$staging_link"
            swap_link "$previous" && sudo -n nginx -t >/dev/null 2>&1 && sudo -n systemctl reload nginx
            rollback_ok=$?
        elif [[ -z "$previous" ]] && (( installed_config )); then
            sudo -n rm -f -- "$site_conf" "$active_link"
            sudo -n nginx -t >/dev/null 2>&1 && sudo -n systemctl reload nginx
            rollback_ok=$?
        fi
        if (( rollback_ok != 0 )); then
            echo 'Nginx rollback failed; leaving candidate container running for recovery' >&2
        elif (( new_started )); then
            docker rm -f -- "$new_container" >/dev/null
        elif (( new_attempted )) && docker container inspect "$new_container" >/dev/null 2>&1; then
            if [[ "$(docker inspect -f '{{ index .Config.Labels "devops.commit" }}' "$new_container")" == "$image_sha" ]]; then
                docker rm -f -- "$new_container" >/dev/null
            fi
        fi
    fi
    sudo -n rm -f -- "$staging_link" >/dev/null 2>&1
    if [[ -n "$docker_config" ]]; then
        rm -rf -- "$docker_config"
    fi
    if [[ "$script_dir" == /tmp/devops-practica-deploy-* ]]; then
        rm -f -- "$script_dir/deploy.sh" "$script_dir/devops-practica.conf" "$script_dir/blue.conf" "$script_dir/green.conf"
        rmdir -- "$script_dir" 2>/dev/null
    fi
    exit "$status"
}
trap cleanup EXIT

command -v docker >/dev/null
command -v curl >/dev/null
sudo -n nginx -v >/dev/null 2>&1
sudo -n systemctl is-active --quiet nginx || {
    echo 'nginx must be installed and running on the host' >&2
    exit 1
}
docker info >/dev/null
sudo -n install -d -m 755 -- "$root" "$nginx_dir"
if [[ ! -d "$data_dir" ]]; then
    sudo -n install -d -o 1000 -g 1000 -m 750 -- "$data_dir"
fi
if [[ ! -f "$secret_file" ]]; then
    openssl rand -hex 32 | sudo -n tee "$secret_file" >/dev/null
    sudo -n chmod 600 "$secret_file"
fi
jwt_secret="$(sudo -n cat "$secret_file")"

if [[ -L "$active_link" ]]; then
    previous="$(readlink -- "$active_link")"
    case "$previous" in
        "$nginx_dir/blue.conf") new_slot=green; new_port=3002 ;;
        "$nginx_dir/green.conf") new_slot=blue; new_port=3001 ;;
        *) echo 'Unknown active nginx target; refusing to change it' >&2; exit 1 ;;
    esac
    if [[ ! -f "$site_conf" ]] || ! cmp -s -- "$source_dir/devops-practica.conf" "$site_conf"; then
        sudo -n install -m 644 -- "$source_dir/devops-practica.conf" "$site_conf"
    fi
else
    new_slot=blue
    new_port=3001
fi
new_container="devops-practica-$new_slot"
for slot in blue green; do
    sudo -n install -m 644 -- "$source_dir/$slot.conf" "$nginx_dir/$slot.conf"
done

docker_config="$(mktemp -d)"
export DOCKER_CONFIG="$docker_config"
printf '%s' "$docker_token" | docker login --username "$docker_user" --password-stdin >/dev/null
unset docker_token
echo "Pulling $image"
docker pull "$image" >/dev/null
echo "Starting $new_container"

docker run --rm --mount "type=bind,src=$data_dir,dst=/app/data" "$image" node -e \
    "const fs=require('fs');fs.accessSync('/app/data',fs.constants.W_OK);const db='/app/data/database.sqlite';if(fs.existsSync(db))fs.accessSync(db,fs.constants.W_OK)" >/dev/null

if docker container inspect "$new_container" >/dev/null 2>&1; then
    [[ "$(docker inspect -f '{{ index .Config.Labels "app" }}' "$new_container")" == devops-practica ]] || {
        echo 'Inactive container name belongs to an unmanaged container; refusing to remove it' >&2
        exit 1
    }
    docker rm -f -- "$new_container" >/dev/null
fi
new_attempted=1
docker run -d --name "$new_container" --memory=256m --label app=devops-practica --label "devops.commit=$image_sha" \
    --add-host=host.docker.internal:host-gateway \
    --env "APP_VERSION=$image_sha" \
    --env "JWT_SECRET=$jwt_secret" \
    --env "OTEL_ENABLED=true" \
    --env "OTEL_SERVICE_NAME=devops-practica" \
    --env "OTEL_EXPORTER_OTLP_ENDPOINT=http://host.docker.internal:4318" \
    --env "OTEL_RESOURCE_ATTRIBUTES=deployment.environment=production,service.version=$image_sha,devops.slot=$new_slot" \
    --restart unless-stopped --publish "127.0.0.1:$new_port:3000" \
    --mount "type=bind,src=$data_dir,dst=/app/data" "$image" >/dev/null
new_started=1

healthy=0
for (( attempt=0; attempt<30; attempt++ )); do
    if curl -fsS --max-time 2 "http://127.0.0.1:$new_port/api/health" 2>/dev/null | grep -Fq "\"version\":\"$image_sha\""; then
        healthy=1
        break
    fi
    [[ "$(docker inspect -f '{{.State.Running}}' "$new_container")" == true ]] || break
    sleep 2
done
(( healthy )) || { echo 'Candidate unhealthy before traffic switch; previous slot retained' >&2; exit 1; }

if [[ -z "$previous" ]]; then
    installed_config=1
    sudo -n install -m 644 -- "$source_dir/devops-practica.conf" "$site_conf"
fi
switched=1
swap_link "$nginx_dir/$new_slot.conf"
sudo -n nginx -t >/dev/null
sudo -n systemctl reload nginx

healthy=0
for (( attempt=0; attempt<10; attempt++ )); do
    if curl -fsS --max-time 2 "http://127.0.0.1:$new_port/api/health" >/dev/null 2>&1 &&
       curl -fsS --max-time 2 -D - -o /dev/null http://127.0.0.1:80/api/health 2>/dev/null |
           tr -d '\r' | grep -Fxiq "X-Devops-Slot: $new_slot"; then
        healthy=1
        break
    fi
    sleep 2
done
(( healthy )) || { echo 'Health check through nginx failed; rolling back' >&2; exit 1; }
switched=0
new_started=0
new_attempted=0
if [[ -n "$previous" ]]; then
    case "$previous" in
        "$nginx_dir/blue.conf") old_slot=blue ;;
        "$nginx_dir/green.conf") old_slot=green ;;
    esac
    old_container="devops-practica-$old_slot"
    if docker container inspect "$old_container" >/dev/null 2>&1 &&
       [[ "$(docker inspect -f '{{ index .Config.Labels "app" }}' "$old_container")" == devops-practica ]]; then
        if ! docker stop --time 30 "$old_container" >/dev/null; then
            echo "Warning: previous container $old_container could not be stopped; review it manually" >&2
        fi
    fi
fi
echo "Deployed commit $image_sha on $new_slot"
docker image prune -f >/dev/null 2>&1 || true
