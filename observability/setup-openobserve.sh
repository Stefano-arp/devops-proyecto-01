#!/usr/bin/env bash
set -Eeuo pipefail

O2_URL="${OPENOBSERVE_URL:-http://127.0.0.1:5080}"
O2_ORG="${OPENOBSERVE_ORG:-default}"
O2_USER="${ZO_ROOT_USER_EMAIL:?Missing ZO_ROOT_USER_EMAIL}"
O2_PASS="${ZO_ROOT_USER_PASSWORD:?Missing ZO_ROOT_USER_PASSWORD}"
WEBHOOK_URL="${ALERT_WEBHOOK_URL:-https://httpbin.org/post}"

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

post_json() {
  local label="$1"
  local url="$2"
  local payload="$3"
  local resp
  resp="$(curl -sS -w "\nHTTP_STATUS:%{http_code}" -u "${O2_USER}:${O2_PASS}" -X POST \
    -H "Content-Type: application/json" \
    -d "$payload" \
    "$url")"
  local code="${resp##*HTTP_STATUS:}"
  local body="${resp%HTTP_STATUS:*}"
  echo "${label}: HTTP ${code}"
  if [[ "$code" != "200" && "$code" != "201" ]]; then
    echo "  Detalle: ${body}"
  fi
}

INFRA_DASHBOARD=$(cat <<EOF
{
  "version": 5,
  "title": "Infraestructura EC2 - Parcial 2",
  "description": "Monitoreo en tiempo real de CPU, Memoria RAM, Ancho de Banda y Temperatura",
  "role": "",
  "owner": "${O2_USER}",
  "tabs": [
    {
      "tabId": "default",
      "name": "Recursos EC2",
      "panels": [
        {
          "id": "panel_cpu",
          "type": "line",
          "title": "Consumo de CPU (%)",
          "description": "Porcentaje de utilizacion de CPU en AWS EC2",
          "layout": { "x": 0, "y": 0, "w": 12, "h": 8, "i": 1 },
          "config": { "show_legends": true, "unit": "percent", "decimals": 2 },
          "queryType": "promql",
          "queries": [
            {
              "query": "ec2_cpu_usage_percent",
              "customQuery": true,
              "vrlFunctionQuery": "",
              "config": { "promql_legend": "CPU %" },
              "fields": {
                "stream": "ec2_cpu_usage_percent",
                "stream_type": "metrics",
                "x": [],
                "y": [],
                "z": [],
                "breakdown": [],
                "filter": { "filterType": "group", "logicalOperator": "AND", "conditions": [] }
              }
            }
          ]
        },
        {
          "id": "panel_ram",
          "type": "line",
          "title": "Consumo de Memoria RAM (%)",
          "description": "Porcentaje de memoria RAM utilizada en AWS EC2",
          "layout": { "x": 12, "y": 0, "w": 12, "h": 8, "i": 2 },
          "config": { "show_legends": true, "unit": "percent", "decimals": 2 },
          "queryType": "promql",
          "queries": [
            {
              "query": "ec2_memory_usage_percent",
              "customQuery": true,
              "vrlFunctionQuery": "",
              "config": { "promql_legend": "RAM %" },
              "fields": {
                "stream": "ec2_memory_usage_percent",
                "stream_type": "metrics",
                "x": [],
                "y": [],
                "z": [],
                "breakdown": [],
                "filter": { "filterType": "group", "logicalOperator": "AND", "conditions": [] }
              }
            }
          ]
        },
        {
          "id": "panel_bandwidth",
          "type": "line",
          "title": "Ancho de Banda de Red (KB/s)",
          "description": "Trafico de red entrante y saliente en AWS EC2",
          "layout": { "x": 0, "y": 8, "w": 12, "h": 8, "i": 3 },
          "config": { "show_legends": true, "decimals": 2 },
          "queryType": "promql",
          "queries": [
            {
              "query": "ec2_network_rx_kbps",
              "customQuery": true,
              "vrlFunctionQuery": "",
              "config": { "promql_legend": "RX KB/s" },
              "fields": {
                "stream": "ec2_network_rx_kbps",
                "stream_type": "metrics",
                "x": [],
                "y": [],
                "z": [],
                "breakdown": [],
                "filter": { "filterType": "group", "logicalOperator": "AND", "conditions": [] }
              }
            },
            {
              "query": "ec2_network_tx_kbps",
              "customQuery": true,
              "vrlFunctionQuery": "",
              "config": { "promql_legend": "TX KB/s" },
              "fields": {
                "stream": "ec2_network_tx_kbps",
                "stream_type": "metrics",
                "x": [],
                "y": [],
                "z": [],
                "breakdown": [],
                "filter": { "filterType": "group", "logicalOperator": "AND", "conditions": [] }
              }
            }
          ]
        },
        {
          "id": "panel_temp",
          "type": "line",
          "title": "Temperatura del Servidor (C)",
          "description": "Telemetria termica de la instancia EC2",
          "layout": { "x": 12, "y": 8, "w": 12, "h": 8, "i": 4 },
          "config": { "show_legends": true, "decimals": 2 },
          "queryType": "promql",
          "queries": [
            {
              "query": "ec2_temperature_celsius",
              "customQuery": true,
              "vrlFunctionQuery": "",
              "config": { "promql_legend": "Temp C" },
              "fields": {
                "stream": "ec2_temperature_celsius",
                "stream_type": "metrics",
                "x": [],
                "y": [],
                "z": [],
                "breakdown": [],
                "filter": { "filterType": "group", "logicalOperator": "AND", "conditions": [] }
              }
            }
          ]
        }
      ]
    }
  ],
  "variables": { "list": [], "showDynamicFilters": true }
}
EOF
)

APP_CICD_DASHBOARD=$(cat <<EOF
{
  "version": 5,
  "title": "Observabilidad Aplicacion y CI/CD - Parcial 2",
  "description": "Trazabilidad CI/CD, volumen HTTP, latencia y errores por endpoint",
  "role": "",
  "owner": "${O2_USER}",
  "tabs": [
    {
      "tabId": "default",
      "name": "Aplicacion y Pipeline",
      "panels": [
        {
          "id": "panel_cicd",
          "type": "bar",
          "title": "Ejecuciones CI/CD por Estado",
          "description": "Resultados de pruebas y despliegues en GitHub Actions",
          "layout": { "x": 0, "y": 0, "w": 12, "h": 8, "i": 1 },
          "config": { "show_legends": true },
          "queryType": "sql",
          "queries": [
            {
              "query": "SELECT status AS x_axis_1, count(*) AS y_axis_1 FROM \"cicd_events\" GROUP BY status",
              "customQuery": true,
              "vrlFunctionQuery": "",
              "config": { "promql_legend": "" },
              "fields": {
                "stream": "cicd_events",
                "stream_type": "logs",
                "x": [{ "label": "status", "alias": "x_axis_1", "column": "status", "color": null }],
                "y": [{ "label": "total", "alias": "y_axis_1", "column": "status", "color": "#5960b2", "aggregationFunction": "count" }],
                "z": [],
                "breakdown": [],
                "filter": { "filterType": "group", "logicalOperator": "AND", "conditions": [] }
              }
            }
          ]
        },
        {
          "id": "panel_rps",
          "type": "line",
          "title": "Peticiones HTTP por Segundo",
          "description": "Volumen de peticiones por endpoint y statusCode",
          "layout": { "x": 12, "y": 0, "w": 12, "h": 8, "i": 2 },
          "config": { "show_legends": true },
          "queryType": "promql",
          "queries": [
            {
              "query": "sum by (endpoint, statusCode) (rate(app_http_requests_total[1m]))",
              "customQuery": true,
              "vrlFunctionQuery": "",
              "config": { "promql_legend": "{{endpoint}} ({{statusCode}})" },
              "fields": {
                "stream": "app_http_requests_total",
                "stream_type": "metrics",
                "x": [],
                "y": [],
                "z": [],
                "breakdown": [],
                "filter": { "filterType": "group", "logicalOperator": "AND", "conditions": [] }
              }
            }
          ]
        },
        {
          "id": "panel_latency",
          "type": "line",
          "title": "Latencia Promedio por Endpoint (ms)",
          "description": "Tiempo de respuesta HTTP por endpoint",
          "layout": { "x": 0, "y": 8, "w": 12, "h": 8, "i": 3 },
          "config": { "show_legends": true },
          "queryType": "promql",
          "queries": [
            {
              "query": "sum by (endpoint) (rate(app_http_request_duration_ms_sum[5m])) / sum by (endpoint) (rate(app_http_request_duration_ms_count[5m]))",
              "customQuery": true,
              "vrlFunctionQuery": "",
              "config": { "promql_legend": "{{endpoint}}" },
              "fields": {
                "stream": "app_http_request_duration_ms_sum",
                "stream_type": "metrics",
                "x": [],
                "y": [],
                "z": [],
                "breakdown": [],
                "filter": { "filterType": "group", "logicalOperator": "AND", "conditions": [] }
              }
            }
          ]
        },
        {
          "id": "panel_errors",
          "type": "line",
          "title": "Errores HTTP por Endpoint",
          "description": "Tasa de respuestas HTTP 4xx/5xx",
          "layout": { "x": 12, "y": 8, "w": 12, "h": 8, "i": 4 },
          "config": { "show_legends": true },
          "queryType": "promql",
          "queries": [
            {
              "query": "sum by (endpoint, statusCode) (increase(app_http_errors_total[5m]))",
              "customQuery": true,
              "vrlFunctionQuery": "",
              "config": { "promql_legend": "{{endpoint}} {{statusCode}}" },
              "fields": {
                "stream": "app_http_errors_total",
                "stream_type": "metrics",
                "x": [],
                "y": [],
                "z": [],
                "breakdown": [],
                "filter": { "filterType": "group", "logicalOperator": "AND", "conditions": [] }
              }
            }
          ]
        }
      ]
    }
  ],
  "variables": { "list": [], "showDynamicFilters": true }
}
EOF
)

post_json "Dashboard Infraestructura EC2" "${O2_URL%/}/api/${O2_ORG}/dashboards?folder=default" "$INFRA_DASHBOARD"
post_json "Dashboard Aplicacion y CI/CD" "${O2_URL%/}/api/${O2_ORG}/dashboards?folder=default" "$APP_CICD_DASHBOARD"

post_json "Template Webhook" "${O2_URL%/}/api/${O2_ORG}/alerts/templates" '{
  "name": "devops_webhook_template",
  "body": "{\"alert\":\"{alert_name}\",\"stream\":\"{stream_name}\",\"org\":\"{org_name}\",\"timestamp\":\"{timestamp}\"}",
  "type": "http"
}'

post_json "Destino Webhook" "${O2_URL%/}/api/${O2_ORG}/alerts/destinations" "{
  \"name\": \"devops_alert_webhook\",
  \"url\": \"${WEBHOOK_URL}\",
  \"method\": \"post\",
  \"template\": \"devops_webhook_template\",
  \"headers\": {},
  \"skip_tls_verify\": true
}"

post_json "Alerta Fallo CI/CD" "${O2_URL%/}/api/v2/${O2_ORG}/alerts" "{
  \"name\": \"Alerta_Fallo_Pipeline_CICD\",
  \"folder_id\": \"default\",
  \"owner\": \"${O2_USER}\",
  \"stream_type\": \"logs\",
  \"stream_name\": \"cicd_events\",
  \"is_real_time\": false,
  \"query_condition\": {
    \"type\": \"sql\",
    \"sql\": \"SELECT count(*) AS total FROM \\\"cicd_events\\\" WHERE status = 'failure'\"
  },
  \"trigger_condition\": {
    \"period\": 5,
    \"operator\": \">=\",
    \"threshold\": 1,
    \"frequency\": 1,
    \"cron\": \"\",
    \"frequency_type\": \"minutes\",
    \"silence\": 5,
    \"timezone\": \"UTC\"
  },
  \"destinations\": [\"devops_alert_webhook\"],
  \"enabled\": true,
  \"description\": \"Detecta fallos en pruebas automatizadas o despliegue CI/CD\"
}"

post_json "Alerta Alto CPU EC2" "${O2_URL%/}/api/v2/${O2_ORG}/alerts" "{
  \"name\": \"Alerta_Alto_CPU_EC2\",
  \"folder_id\": \"default\",
  \"owner\": \"${O2_USER}\",
  \"stream_type\": \"metrics\",
  \"stream_name\": \"ec2_cpu_usage_percent\",
  \"is_real_time\": false,
  \"query_condition\": {
    \"type\": \"sql\",
    \"sql\": \"SELECT avg(value) AS total FROM \\\"ec2_cpu_usage_percent\\\"\"
  },
  \"trigger_condition\": {
    \"period\": 5,
    \"operator\": \">=\",
    \"threshold\": 80,
    \"frequency\": 1,
    \"cron\": \"\",
    \"frequency_type\": \"minutes\",
    \"silence\": 5,
    \"timezone\": \"UTC\"
  },
  \"destinations\": [\"devops_alert_webhook\"],
  \"enabled\": true,
  \"description\": \"Alerta cuando el uso de CPU en EC2 supera 80%\"
}"

post_json "Alerta Alta Temperatura EC2" "${O2_URL%/}/api/v2/${O2_ORG}/alerts" "{
  \"name\": \"Alerta_Alta_Temperatura_EC2\",
  \"folder_id\": \"default\",
  \"owner\": \"${O2_USER}\",
  \"stream_type\": \"metrics\",
  \"stream_name\": \"ec2_temperature_celsius\",
  \"is_real_time\": false,
  \"query_condition\": {
    \"type\": \"sql\",
    \"sql\": \"SELECT avg(value) AS total FROM \\\"ec2_temperature_celsius\\\"\"
  },
  \"trigger_condition\": {
    \"period\": 5,
    \"operator\": \">=\",
    \"threshold\": 75,
    \"frequency\": 1,
    \"cron\": \"\",
    \"frequency_type\": \"minutes\",
    \"silence\": 5,
    \"timezone\": \"UTC\"
  },
  \"destinations\": [\"devops_alert_webhook\"],
  \"enabled\": true,
  \"description\": \"Alerta cuando la temperatura del servidor supera 75 C\"
}"

post_json "Alerta Errores HTTP App" "${O2_URL%/}/api/v2/${O2_ORG}/alerts" "{
  \"name\": \"Alerta_Errores_HTTP_App\",
  \"folder_id\": \"default\",
  \"owner\": \"${O2_USER}\",
  \"stream_type\": \"logs\",
  \"stream_name\": \"devops_app\",
  \"is_real_time\": false,
  \"query_condition\": {
    \"type\": \"sql\",
    \"sql\": \"SELECT count(*) AS total FROM \\\"devops_app\\\" WHERE statuscode >= 400\"
  },
  \"trigger_condition\": {
    \"period\": 5,
    \"operator\": \">=\",
    \"threshold\": 5,
    \"frequency\": 1,
    \"cron\": \"\",
    \"frequency_type\": \"minutes\",
    \"silence\": 5,
    \"timezone\": \"UTC\"
  },
  \"destinations\": [\"devops_alert_webhook\"],
  \"enabled\": true,
  \"description\": \"Alerta cuando la aplicacion registra errores HTTP 4xx o 5xx\"
}"

echo "Provisioning de OpenObserve completado."
