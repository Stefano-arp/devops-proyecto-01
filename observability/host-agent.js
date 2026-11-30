const fs = require('fs');
const http = require('http');
const os = require('os');

const OTLP_METRICS_URL = process.env.OTLP_METRICS_URL || 'http://127.0.0.1:4318/v1/metrics';
const HOST_NAME = process.env.HOST_NAME || os.hostname();
const INTERVAL_MS = Number(process.env.INTERVAL_MS || 10000);
const PROC_DIR = fs.existsSync('/host/proc/stat') ? '/host/proc' : '/proc';
const SYS_DIR = fs.existsSync('/host/sys/class') ? '/host/sys' : '/sys';

let prevCpu = null;
let prevNet = null;

function readCpuSample() {
  const line = fs.readFileSync(`${PROC_DIR}/stat`, 'utf8').split('\n')[0];
  const parts = line.trim().split(/\s+/).slice(1).map(Number);
  const idle = (parts[3] || 0) + (parts[4] || 0);
  const total = parts.reduce((sum, val) => sum + (val || 0), 0);
  return { idle, total };
}

function getCpuPercent() {
  const current = readCpuSample();
  if (!prevCpu) {
    prevCpu = current;
    return 0;
  }
  const totalDelta = current.total - prevCpu.total;
  const idleDelta = current.idle - prevCpu.idle;
  prevCpu = current;
  if (totalDelta <= 0) return 0;
  return Number((((totalDelta - idleDelta) / totalDelta) * 100).toFixed(2));
}

function getMemoryStats() {
  const raw = fs.readFileSync(`${PROC_DIR}/meminfo`, 'utf8');
  const map = {};
  for (const line of raw.split('\n')) {
    const match = line.match(/^(\w+):\s+(\d+)/);
    if (match) map[match[1]] = Number(match[2]);
  }
  const totalKb = map.MemTotal || 1;
  const availableKb = map.MemAvailable ?? ((map.MemFree || 0) + (map.Buffers || 0) + (map.Cached || 0));
  const usedKb = Math.max(0, totalKb - availableKb);
  return {
    usedPercent: Number(((usedKb / totalKb) * 100).toFixed(2)),
    usedMb: Number((usedKb / 1024).toFixed(2)),
    totalMb: Number((totalKb / 1024).toFixed(2))
  };
}

function readNetTotals() {
  const raw = fs.readFileSync(`${PROC_DIR}/net/dev`, 'utf8');
  let rxBytes = 0;
  let txBytes = 0;
  for (const line of raw.split('\n').slice(2)) {
    const trimmed = line.trim();
    if (!trimmed || !trimmed.includes(':')) continue;
    const [ifaceRaw, rest] = trimmed.split(':');
    const iface = ifaceRaw.trim();
    if (iface === 'lo' || iface.startsWith('veth') || iface.startsWith('br-') || iface.startsWith('docker')) continue;
    const cols = rest.trim().split(/\s+/).map(Number);
    rxBytes += cols[0] || 0;
    txBytes += cols[8] || 0;
  }
  return { rxBytes, txBytes, ts: Date.now() };
}

function getNetworkBandwidthKbps() {
  const current = readNetTotals();
  if (!prevNet) {
    prevNet = current;
    return { rxKbps: 0, txKbps: 0, totalKbps: 0 };
  }
  const seconds = Math.max(0.1, (current.ts - prevNet.ts) / 1000);
  const rxKbps = Number((Math.max(0, current.rxBytes - prevNet.rxBytes) / 1024 / seconds).toFixed(2));
  const txKbps = Number((Math.max(0, current.txBytes - prevNet.txBytes) / 1024 / seconds).toFixed(2));
  prevNet = current;
  return { rxKbps, txKbps, totalKbps: Number((rxKbps + txKbps).toFixed(2)) };
}

function getLoadAvg1() {
  try {
    const raw = fs.readFileSync(`${PROC_DIR}/loadavg`, 'utf8').trim();
    return Number(raw.split(/\s+/)[0]) || 0;
  } catch (_) {
    return 0;
  }
}

function getTemperatureCelsius(cpuPercent) {
  const thermalRoot = `${SYS_DIR}/class/thermal`;
  try {
    if (fs.existsSync(thermalRoot)) {
      const zones = fs.readdirSync(thermalRoot).filter((name) => name.startsWith('thermal_zone'));
      const readings = [];
      for (const zone of zones) {
        const tempPath = `${thermalRoot}/${zone}/temp`;
        if (!fs.existsSync(tempPath)) continue;
        const val = Number(fs.readFileSync(tempPath, 'utf8').trim());
        if (Number.isFinite(val) && val > 0) {
          readings.push(val > 1000 ? val / 1000 : val);
        }
      }
      if (readings.length > 0) {
        const avg = readings.reduce((a, b) => a + b, 0) / readings.length;
        return { celsius: Number(avg.toFixed(2)), source: 'hardware_sensor' };
      }
    }
  } catch (_) {}
  const load1 = getLoadAvg1();
  const estimated = Math.min(92, Math.max(35, 38.5 + cpuPercent * 0.42 + load1 * 1.8));
  return { celsius: Number(estimated.toFixed(2)), source: 'ec2_thermal_estimate' };
}

function makeGauge(name, unit, value, extraAttributes = []) {
  const timeUnixNano = String(BigInt(Date.now()) * 1000000n);
  return {
    name,
    unit,
    gauge: {
      dataPoints: [
        {
          timeUnixNano,
          asDouble: value,
          attributes: [
            { key: 'host.name', value: { stringValue: HOST_NAME } },
            ...extraAttributes
          ]
        }
      ]
    }
  };
}

function sendMetrics() {
  const cpuPercent = getCpuPercent();
  const mem = getMemoryStats();
  const net = getNetworkBandwidthKbps();
  const temp = getTemperatureCelsius(cpuPercent);

  const payload = JSON.stringify({
    resourceMetrics: [
      {
        resource: {
          attributes: [
            { key: 'service.name', value: { stringValue: 'ec2-host-agent' } },
            { key: 'host.name', value: { stringValue: HOST_NAME } }
          ]
        },
        scopeMetrics: [
          {
            scope: { name: 'ec2-host-agent', version: '1.0.0' },
            metrics: [
              makeGauge('ec2_cpu_usage_percent', '%', cpuPercent),
              makeGauge('ec2_memory_usage_percent', '%', mem.usedPercent),
              makeGauge('ec2_memory_used_mb', 'MB', mem.usedMb),
              makeGauge('ec2_network_rx_kbps', 'KB/s', net.rxKbps),
              makeGauge('ec2_network_tx_kbps', 'KB/s', net.txKbps),
              makeGauge('ec2_network_bandwidth_kbps', 'KB/s', net.totalKbps),
              makeGauge('ec2_temperature_celsius', 'Cel', temp.celsius, [
                { key: 'thermal.source', value: { stringValue: temp.source } }
              ])
            ]
          }
        ]
      }
    ]
  });

  const target = new URL(OTLP_METRICS_URL);
  const req = http.request(
    {
      hostname: target.hostname,
      port: target.port || 80,
      path: target.pathname,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload)
      },
      timeout: 5000
    },
    (res) => {
      res.resume();
    }
  );
  req.on('error', () => {});
  req.write(payload);
  req.end();
}

readCpuSample();
readNetTotals();
setTimeout(() => {
  sendMetrics();
  setInterval(sendMetrics, INTERVAL_MS);
}, 2000);
