const { trace, metrics, SpanKind, SpanStatusCode } = require('@opentelemetry/api');
const { logs, SeverityNumber } = require('@opentelemetry/api-logs');
const { NodeSDK } = require('@opentelemetry/sdk-node');
const { defaultResource, resourceFromAttributes } = require('@opentelemetry/resources');
const { PeriodicExportingMetricReader } = require('@opentelemetry/sdk-metrics');
const { LoggerProvider, BatchLogRecordProcessor } = require('@opentelemetry/sdk-logs');
const { OTLPTraceExporter } = require('@opentelemetry/exporter-trace-otlp-http');
const { OTLPMetricExporter } = require('@opentelemetry/exporter-metrics-otlp-http');
const { OTLPLogExporter } = require('@opentelemetry/exporter-logs-otlp-http');
const { HttpInstrumentation } = require('@opentelemetry/instrumentation-http');
const { ExpressInstrumentation } = require('@opentelemetry/instrumentation-express');

const SERVICE_NAME = process.env.OTEL_SERVICE_NAME || 'devops-practica';
const SERVICE_VERSION = process.env.APP_VERSION || 'local';
const OTLP_BASE = (process.env.OTEL_EXPORTER_OTLP_ENDPOINT || 'http://127.0.0.1:4318').replace(/\/$/, '');

let sdk = null;
let loggerProvider = null;
let started = false;

function startTelemetry() {
  if (started || process.env.OTEL_ENABLED !== 'true') return;
  started = true;
  const headers = {};
  if (process.env.OTEL_AUTH_HEADER) {
    headers.Authorization = process.env.OTEL_AUTH_HEADER;
  }
  const resource = defaultResource().merge(
    resourceFromAttributes({
      'service.name': SERVICE_NAME,
      'service.version': SERVICE_VERSION,
      'deployment.environment': process.env.NODE_ENV || 'development'
    })
  );
  loggerProvider = new LoggerProvider({
    resource,
    processors: [
      new BatchLogRecordProcessor({
        exporter: new OTLPLogExporter({
          url: `${OTLP_BASE}/v1/logs`,
          headers
        })
      })
    ]
  });
  logs.setGlobalLoggerProvider(loggerProvider);
  sdk = new NodeSDK({
    resource,
    traceExporter: new OTLPTraceExporter({
      url: `${OTLP_BASE}/v1/traces`,
      headers
    }),
    metricReaders: [
      new PeriodicExportingMetricReader({
        exporter: new OTLPMetricExporter({
          url: `${OTLP_BASE}/v1/metrics`,
          headers
        }),
        exportIntervalMillis: Number(process.env.OTEL_METRIC_INTERVAL_MS || 10000)
      })
    ],
    instrumentations: [
      new HttpInstrumentation(),
      new ExpressInstrumentation()
    ]
  });
  sdk.start();
}

async function shutdownTelemetry() {
  if (loggerProvider) {
    try {
      await loggerProvider.shutdown();
    } catch (_) {}
  }
  if (sdk) {
    try {
      await sdk.shutdown();
    } catch (_) {}
  }
}

startTelemetry();

const meter = metrics.getMeter(SERVICE_NAME, SERVICE_VERSION);
const tracer = trace.getTracer(SERVICE_NAME, SERVICE_VERSION);

const httpRequestsCounter = meter.createCounter('app_http_requests_total', {
  description: 'Total HTTP requests processed'
});

const httpErrorsCounter = meter.createCounter('app_http_errors_total', {
  description: 'Total HTTP error responses'
});

const httpDurationHistogram = meter.createHistogram('app_http_request_duration_ms', {
  description: 'HTTP request latency in milliseconds',
  unit: 'ms'
});

const SEVERITY_MAP = {
  DEBUG: SeverityNumber.DEBUG,
  INFO: SeverityNumber.INFO,
  WARN: SeverityNumber.WARN,
  ERROR: SeverityNumber.ERROR
};

function emitLog(level, message, attributes = {}) {
  const activeSpan = trace.getActiveSpan();
  const spanContext = activeSpan ? activeSpan.spanContext() : null;
  const timestamp = new Date().toISOString();
  const enriched = {
    ...attributes,
    timestamp,
    service: SERVICE_NAME,
    version: SERVICE_VERSION
  };
  if (spanContext) {
    enriched.trace_id = spanContext.traceId;
    enriched.span_id = spanContext.spanId;
  }
  const logger = loggerProvider
    ? loggerProvider.getLogger(SERVICE_NAME, SERVICE_VERSION)
    : logs.getLogger(SERVICE_NAME, SERVICE_VERSION);
  logger.emit({
    severityNumber: SEVERITY_MAP[level] || SeverityNumber.INFO,
    severityText: level,
    body: message,
    attributes: enriched
  });
}

function withDbSpan(operation, sql, fn) {
  return tracer.startActiveSpan(
    `db.sqlite.${operation}`,
    {
      kind: SpanKind.CLIENT,
      attributes: {
        'db.system': 'sqlite',
        'db.operation': operation,
        'db.statement': sql
      }
    },
    async (span) => {
      try {
        const result = await fn();
        span.setStatus({ code: SpanStatusCode.OK });
        return result;
      } catch (error) {
        span.recordException(error);
        span.setStatus({ code: SpanStatusCode.ERROR, message: error.message });
        throw error;
      } finally {
        span.end();
      }
    }
  );
}

function telemetryMiddleware(req, res, next) {
  const start = process.hrtime.bigint();
  res.on('finish', () => {
    const durationMs = Number(process.hrtime.bigint() - start) / 1e6;
    const endpoint = req.route ? `${req.baseUrl || ''}${req.route.path}` : req.path;
    const statusCode = res.statusCode;
    const attrs = {
      method: req.method,
      endpoint,
      statusCode
    };
    httpRequestsCounter.add(1, attrs);
    httpDurationHistogram.record(Number(durationMs.toFixed(2)), attrs);
    if (statusCode >= 400) {
      httpErrorsCounter.add(1, attrs);
    }
    const level = statusCode >= 500 ? 'ERROR' : statusCode >= 400 ? 'WARN' : 'INFO';
    emitLog(level, `${req.method} ${endpoint} ${statusCode}`, {
      event: 'http_request',
      method: req.method,
      endpoint,
      statusCode,
      duration_ms: Number(durationMs.toFixed(2))
    });
  });
  next();
}

module.exports = {
  startTelemetry,
  shutdownTelemetry,
  telemetryMiddleware,
  withDbSpan,
  emitLog
};
