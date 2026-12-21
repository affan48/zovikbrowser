
import { app, powerMonitor } from 'electron';
import { freemem, totalmem } from 'node:os';
import type { PerformanceSettings } from '../shared/browser';

export const performanceDefaults: PerformanceSettings = {
  profile: 'balanced', inactiveMinutes: 5, cacheMiB: 256, exclusions: [],
};

export function settings(value: Partial<PerformanceSettings> | undefined): PerformanceSettings {
  const config = value ?? {};
  return {
    profile: config.profile === 'memory' || config.profile === 'high' ? config.profile : 'balanced',
    inactiveMinutes: bounded(config.inactiveMinutes, 1, 120, 5),
    cacheMiB: bounded(config.cacheMiB, 32, 2048, 256),
    exclusions: Array.isArray(config.exclusions) ? [...new Set(config.exclusions.filter(validHost))].slice(0, 32) : [],
  };
}

function bounded(value: unknown, min: number, max: number, fallback: number) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max ? value : fallback;
}

export function validHost(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 253 &&
    /^(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)*[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/.test(value);
}

export function excluded(url: string, hosts: string[]) {
  const hostname = URL.parse(url)?.hostname.replace(/\.$/, '');
  return hosts.some((host) => hostname === host || hostname?.endsWith('.' + host));
}

export function availableResources() {
  const processes = app.getAppMetrics();
  return {
    workingSetMiB: processes.reduce((sum, process) => sum + process.memory.workingSetSize, 0) / 1024,
    cpuPercent: processes.reduce((sum, process) => sum + process.cpu.percentCPUUsage, 0),
    freeMiB: freemem() / 1048576,
    totalMiB: totalmem() / 1048576,
    battery: powerMonitor.isOnBatteryPower(),
  };
}
