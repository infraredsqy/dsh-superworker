import type { DiscoveredHost, HostModel, HostModelsReading } from '../hosts/types';
import { pyIndented, run } from './out';

function hostLines(host: DiscoveredHost, lines: string[], indent: string): void {
  if (host.modelFormat !== null) lines.push(`${indent}modelFormat:  ${host.modelFormat}`);
  lines.push(`${indent}defaultModel: ${host.defaultModel ?? '(host default)'}`);
  if (host.capabilities.length > 0) lines.push(`${indent}capabilities: ${host.capabilities.join(', ')}`);
  if (host.requireExplicitModel !== null) {
    lines.push(`${indent}requireExplicitModel: ${host.requireExplicitModel}`);
  }
}

function modelLabelOf(model: HostModel | { readonly id: string; readonly label: string }): string {
  return model.label === model.id ? model.id : `${model.label} (${model.id})`;
}

export const hostsVerb = run('hosts', async (call) => {
  const { values, io } = call;
  // Discovery and loopback probing live outside the words layer; the seam comes in through WordsIO.
  const probed = io.hostsProbe === undefined ? [] : await io.hostsProbe.discover(io.homeDir);
  const hosts = probed.map((entry) => entry.capability);
  const wanted = typeof values.models === 'string' && values.models.trim().length > 0 ? values.models.trim() : undefined;

  if (wanted !== undefined) {
    const target = probed.find((entry) => entry.capability.host === wanted);
    if (target === undefined) {
      if (values.json === true) {
        return { stdout: pyIndented({ hosts: [], models: null }) };
      }
      return { stdout: `no online host named ${wanted} was discovered on this machine.` };
    }
    const reading: HostModelsReading = await io.hostsProbe!.fetchModels(target);
    if (values.json === true) {
      return { stdout: pyIndented({ hosts: [target.capability], models: reading }) };
    }
    const lines: string[] = [`Online host ${target.capability.host} (pid ${target.capability.pid}, port ${target.capability.port}):`];
    hostLines(target.capability, lines, '  ');
    if (reading.supported) {
      lines.push('  models:');
      if (reading.models.length === 0) lines.push('    (no models reported)');
      for (const model of reading.models) {
        lines.push(`    ${model.id}  ${model.label}${model.group === undefined ? '' : `  [${model.group}]`}`);
      }
      if (reading.defaultModel !== null) lines.push(`  defaultModel: ${modelLabelOf(reading.defaultModel)}`);
      lines.push(`  complete: ${reading.complete}`);
    } else {
      lines.push('  models: unavailable (falling back to /health)');
      if (reading.detail !== undefined) lines.push(`  detail: ${reading.detail}`);
      if (reading.defaultModel !== null) lines.push(`  defaultModel: ${modelLabelOf(reading.defaultModel)}`);
      if (reading.modelFormat !== null) lines.push(`  modelFormat: ${reading.modelFormat}`);
    }
    return { stdout: lines.join('\n') };
  }

  if (values.json === true) {
    return { stdout: pyIndented({ hosts }) };
  }
  if (hosts.length === 0) {
    return {
      stdout: 'no online superworker hosts discovered on this machine.',
    };
  }
  const lines: string[] = ['Online hosts:'];
  for (const h of hosts) {
    lines.push(`  ${h.host}  (pid ${h.pid}, port ${h.port})`);
    hostLines(h, lines, '    ');
  }
  return { stdout: lines.join('\n') };
});
