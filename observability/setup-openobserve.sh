#!/usr/bin/env bash
set -Eeuo pipefail

O2_URL="${OPENOBSERVE_URL:-http://127.0.0.1:5080}"
O2_ORG="${OPENOBSERVE_ORG:-default}"
O2_USER="${ZO_ROOT_USER_EMAIL:?Missing ZO_ROOT_USER_EMAIL}"
O2_PASS="${ZO_ROOT_USER_PASSWORD:?Missing ZO_ROOT_USER_PASSWORD}"

for ((i=0; i<30; i++)); do
  if curl -fsS "${O2_URL%/}/healthz" >/dev/null 2>&1; then
    break
  fi
  sleep 2
done

curl -fsS -u "${O2_USER}:${O2_PASS}" -X POST \
  -H "Content-Type: application/json" \
  -d '[{"event_type":"system_init","stage":"observability_bootstrap","status":"success","commit_sha":"init","branch":"main","actor":"setup-script","timestamp":"'"$(date -u +%Y-%m-%dT%H:%M:%SZ)"'"}]' \
  "${O2_URL%/}/api/${O2_ORG}/cicd_events/_json" >/dev/null

create_dashboard() {
  local payload="$1"
  curl -sS -o /dev/null -w "%{http_code}" -u "${O2_USER}:${O2_PASS}" -X POST \
    -H "Content-Type: application/json" \
    -d "$payload" \
    "${O2_URL%/}/api/v2/${O2_ORG}/dashboards?folder=default"
}

INFRA_DASHBOARD='{
  "version": 2,
  "title": "Infraestructura EC2 - Parcial 2",
  "description": "Monitoreo en tiempo real de CPU, Memoria RAM, Ancho de Banda y Temperatura",
  "tabs": [
    {
      "tabId": "infra_tab",
      "name": "Recursos EC2",
      "panels": [
        {
          "id": "panel_cpu",
          "type": "line",
          "title": "Consumo de CPU (%)",
          "description": "Porcentaje de utilizacion de CPU en AWS EC2",
          "queryType": "promql",
          "queries": [
            {
              "query": "ec2_cpu_usage_percent",
              "customQuery": true,
              "queryType": "promql",
              "fields": { "stream": "ec2_cpu_usage_percent", "stream_type": "metrics", "x": [], "y": [], "z": [], "filter": [] },
              "config": { "promql_legend": "CPU %" }
            }
          ],
          "layout": { "x": 0, "y": 0, "w": 6, "h": 5, "i": 1 },
          "config": { "show_legends": true, "unit": "percent" }
        },
        {
          "id": "panel_ram",
          "type": "line",
          "title": "Consumo de Memoria RAM (%)",
          "description": "Porcentaje de memoria RAM utilizada en AWS EC2",
          "queryType": "promql",
          "queries": [
            {
              "query": "ec2_memory_usage_percent",
              "customQuery": true,
              "queryType": "promql",
              "fields": { "stream": "ec2_memory_usage_percent", "stream_type": "metrics", "x": [], "y": [], "z": [], "filter": [] },
              "config": { "promql_legend": "RAM %" }
            }
          ],
          "layout": { "x": 6, "y": 0, "w": 6, "h": 5, "i": 2 },
          "config": { "show_legends": true, "unit": "percent" }
        },
        {
          "id": "panel_bandwidth",
          "type": "line",
          "title": "Ancho de Banda de Red (KB/s)",
          "description": "Trafico de red entrante y saliente en AWS EC2",
          "queryType": "promql",
          "queries": [
            {
              "query": "ec2_network_rx_kbps",
              "customQuery": true,
              "queryType": "promql",
              "fields": { "stream": "ec2_network_rx_kbps", "stream_type": "metrics", "x": [], "y": [], "z": [], "filter": [] },
              "config": { "promql_legend": "RX KB/s" }
            },
            {
              "query": "ec2_network_tx_kbps",
              "customQuery": true,
              "queryType": "promql",
              "fields": { "stream": "ec2_network_tx_kbps", "stream_type": "metrics", "x": [], "y": [], "z": [], "filter": [] },
              "config": { "promql_legend": "TX KB/s" }
            }
          ],
          "layout": { "x": 0, "y": 5, "w": 6, "h": 5, "i": 3 },
          "config": { "show_legends": true }
        },
        {
          "id": "panel_temp",
          "type": "line",
          "title": "Temperatura del Servidor (C)",
          "description": "Telemetria termica de la instancia EC2",
          "queryType": "promql",
          "queries": [
            {
              "query": "ec2_temperature_celsius",
              "customQuery": true,
              "queryType": "promql",
              "fields": { "stream": "ec2_temperature_celsius", "stream_type": "metrics", "x": [], "y": [], "z": [], "filter": [] },
              "config": { "promql_legend": "Temp C" }
            }
          ],
          "layout": { "x": 6, "y": 5, "w": 6, "h": 5, "i": 4 },
          "config": { "show_legends": true }
        }
      ]
    }
  ],
  "variables": { "list": [], "showDynamicFilters": true }
}'

APP_CICD_DASHBOARD='{
  "version": 2,
  "title": "Observabilidad Aplicacion y CI/CD - Parcial 2",
  "description": "Trazabilidad CI/CD, volumen HTTP, latencia y errores por endpoint",
  "tabs": [
    {
      "tabId": "app_tab",
      "name": "Aplicacion y Pipeline",
      "panels": [
        {
          "id": "panel_cicd",
          "type": "bar",
          "title": "Ejecuciones CI/CD por Estado",
          "description": "Resultados de pruebas y despliegues en GitHub Actions",
          "queryType": "sql",
          "queries": [
            {
              "query": "SELECT status, count(*) AS total FROM \"cicd_events\" GROUP BY status",
              "customQuery": true,
              "queryType": "sql",
              "fields": {
                "stream": "cicd_events",
                "stream_type": "logs",
                "x": [{ "label": "status", "alias": "status", "column": "status", "color": null }],
                "y": [{ "label": "total", "alias": "total", "column": "total", "color": null }],
                "z": [],
                "filter": []
              }
            }
          ],
          "layout": { "x": 0, "y": 0, "w": 6, "h": 5, "i": 1 },
          "config": { "show_legends": true }
        },
        {
          "id": "panel_rps",
          "type": "line",
          "title": "Peticiones HTTP por Segundo",
          "description": "Volumen de peticiones por endpoint y statusCode",
          "queryType": "promql",
          "queries": [
            {
              "query": "sum by (endpoint, statusCode) (rate(app_http_requests_total[1m]))",
              "customQuery": true,
              "queryType": "promql",
              "fields": { "stream": "app_http_requests_total", "stream_type": "metrics", "x": [], "y": [], "z": [], "filter": [] },
              "config": { "promql_legend": "{{endpoint}} ({{statusCode}})" }
            }
          ],
          "layout": { "x": 6, "y": 0, "w": 6, "h": 5, "i": 2 },
          "config": { "show_legends": true }
        },
        {
          "id": "panel_latency",
          "type": "line",
          "title": "Latencia Promedio por Endpoint (ms)",
          "description": "Tiempo de respuesta HTTP por endpoint",
          "queryType": "promql",
          "queries": [
            {
              "query": "sum by (endpoint) (rate(app_http_request_duration_ms_sum[5m])) / sum by (endpoint) (rate(app_http_request_duration_ms_count[5m]))",
              "customQuery": true,
              "queryType": "promql",
              "fields": { "stream": "app_http_request_duration_ms_sum", "stream_type": "metrics", "x": [], "y": [], "z": [], "filter": [] },
              "config": { "promql_legend": "{{endpoint}}" }
            }
          ],
          "layout": { "x": 0, "y": 5, "w": 6, "h": 5, "i": 3 },
          "config": { "show_legends": true }
        },
        {
          "id": "panel_errors",
          "type": "line",
          "title": "Errores HTTP por Endpoint",
          "description": "Tasa de respuestas HTTP 4xx/5xx",
          "queryType": "promql",
          "queries": [
            {
              "query": "sum by (endpoint, statusCode) (increase(app_http_errors_total[5m]))",
              "customQuery": true,
              "queryType": "promql",
              "fields": { "stream": "app_http_errors_total", "stream_type": "metrics", "x": [], "y": [], "z": [], "filter": [] },
              "config": { "promql_legend": "{{endpoint}} {{statusCode}}" }
            }
          ],
          "layout": { "x": 6, "y": 5, "w": 6, "h": 5, "i": 4 },
          "config": { "show_legends": true }
        }
      ]
    }
  ],
  "variables": { "list": [], "showDynamicFilters": true }
}'

code1="$(create_dashboard "$INFRA_DASHBOARD")"
code2="$(create_dashboard "$APP_CICD_DASHBOARD")"
echo "Dashboard Infraestructura EC2 HTTP $code1"
echo "Dashboard Aplicacion y CI/CD HTTP $code2"

curl -sS -o /dev/null -u "${O2_USER}:${O2_PASS}" -X POST \
  -H "Content-Type: application/json" \
  -d '{
    "name": "devops_webhook_template",
    "body": "{\"alert\":\"{alert_name}\",\"stream\":\"{stream_name}\",\"org\":\"{org_name}\",\"timestamp\":\"{timestamp}\"}",
    "type": "http"
  }' \
  "${O2_URL%/}/api/${O2_ORG}/alerts/templates" || true

curl -sS -o /dev/null -u "${O2_USER}:${O2_PASS}" -X POST \
  -H "Content-Type: application/json" \
  -d '{
    "name": "devops_local_webhook",
    "url": "http://127.0.0.1:80/api/health",
    "method": "get",
    "template": "devops_webhook_template",
    "headers": {},
    "skip_tls_verify": true
  }' \
  "${O2_URL%/}/api/${O2_ORG}/alerts/destinations" || true

create_alert() {
  local payload="$1"
  local code
  code="$(curl -sS -o /dev/null -w "%{http_code}" -u "${O2_USER}:${O2_PASS}" -X POST \
    -H "Content-Type: application/json" \
    -d "$payload" \
    "${O2_URL%/}/api/v2/${O2_ORG}/alerts?folder=default")"
  echo "Alert create HTTP $code"
}

create_alert '{
  "name": "Alerta_Fallo_Pipeline_CICD",
  "stream_type": "logs",
  "stream_name": "cicd_events",
  "is_real_time": false,
  "query_condition": {
    "type": "sql",
    "sql": "SELECT count(*) AS total FROM \"cicd_events\" WHERE status = '\''failure'\''",
    "aggregation": null,
    "vrl_function": null,
    "multi_time_range": []
  },
  "trigger_condition": {
    "period": 5,
    "operator": ">=",
    "threshold": 1,
    "frequency": 1,
    "cron": "",
    "frequency_type": "minutes",
    "silence": 5,
    "timezone": "UTC"
  },
  "destinations": ["devops_local_webhook"],
  "enabled": true,
  "description": "Detecta fallos en pruebas automatizadas o despliegue CI/CD"
}'

create_alert '{
  "name": "Alerta_Alto_CPU_EC2",
  "stream_type": "metrics",
  "stream_name": "ec2_cpu_usage_percent",
  "is_real_time": false,
  "query_condition": {
    "type": "promql",
    "promql": "avg(ec2_cpu_usage_percent)",
    "aggregation": null,
    "vrl_function": null,
    "multi_time_range": []
  },
  "trigger_condition": {
    "period": 5,
    "operator": ">=",
    "threshold": 80,
    "frequency": 1,
    "cron": "",
    "frequency_type": "minutes",
    "silence": 5,
    "timezone": "UTC"
  },
  "destinations": ["devops_local_webhook"],
  "enabled": true,
  "description": "Alerta cuando el uso de CPU en EC2 supera 80%"
}'

create_alert '{
  "name": "Alerta_Alta_Temperatura_EC2",
  "stream_type": "metrics",
  "stream_name": "ec2_temperature_celsius",
  "is_real_time": false,
  "query_condition": {
    "type": "promql",
    "promql": "avg(ec2_temperature_celsius)",
    "aggregation": null,
    "vrl_function": null,
    "multi_time_range": []
  },
  "trigger_condition": {
    "period": 5,
    "operator": ">=",
    "threshold": 75,
    "frequency": 1,
    "cron": "",
    "frequency_type": "minutes",
    "silence": 5,
    "timezone": "UTC"
  },
  "destinations": ["devops_local_webhook"],
  "enabled": true,
  "description": "Alerta cuando la temperatura estimada del servidor supera 75 C"
}'

echo "Provisioning de OpenObserve completado."
