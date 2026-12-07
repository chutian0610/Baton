import { execFile } from 'node:child_process';
import {
  mkdir,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';
import { USAGE, type DaemonConfig, type ServiceAction } from './config.js';

const exec = promisify(execFile);
const SERVICE_LABEL = 'com.baton.daemon';
const HEALTH_TIMEOUT_MS = 1_500;
const START_TIMEOUT_MS = 10_000;

export interface ServiceDependencies {
  entryPath?: string;
  commandPath?: string;
  home?: string;
}
export interface ServiceRuntime {
  exec: typeof exec;
  fetch?: typeof fetch;
  uid?: number;
}

export class ServiceError extends Error {
  override name = 'ServiceError';
}

interface LaunchdPlist {
  ProgramArguments?: string[];
}

interface ServiceState {
  installed: boolean;
  loaded: boolean;
  running: boolean;
  endpoint?: string;
  healthy?: boolean;
  plistPath: string;
  logPath: string;
}

export async function runServiceCommand(
  action: ServiceAction,
  config: DaemonConfig,
  dependencies: ServiceDependencies = {},
  runtime: ServiceRuntime = { exec, uid: process.getuid?.() },
): Promise<void> {
  if (process.platform !== 'darwin') {
    throw new ServiceError('baton service is currently supported on macOS only');
  }

  const home = dependencies.home ?? homedir();
  const plistPath = join(home, 'Library', 'LaunchAgents', `${SERVICE_LABEL}.plist`);
  const logPath = join(home, 'Library', 'Logs', 'baton.log');
  const domain = `gui/${runtime.uid ?? ''}`;
  const serviceTarget = `${domain}/${SERVICE_LABEL}`;

  if (action === 'install') {
    await installService({ config, dependencies, home, plistPath, logPath, domain, serviceTarget, runtime });
    return;
  }

  if (action === 'status') {
    const state = await readServiceState({ plistPath, logPath, serviceTarget, runtime });
    process.stdout.write(formatServiceState(state));
    return;
  }

  const plist = await readPlist(plistPath);
  if (!plist) {
    throw new ServiceError(`Baton service is not installed: ${plistPath}`);
  }

  if (action === 'start') {
    await startService(serviceTarget, plistPath, runtime);
    await waitForService({ plistPath, logPath }, serviceTarget, runtime, await endpointFromPlist(plist));
    process.stdout.write(`Baton service started: ${serviceTarget}\n`);
    return;
  }

  if (action === 'stop') {
    await bootoutService(serviceTarget, runtime);
    process.stdout.write(`Baton service stopped: ${serviceTarget}\n`);
    return;
  }

  if (action === 'restart') {
    await bootoutService(serviceTarget, runtime);
    await bootstrapService(plistPath, runtime);
    await waitForService({ plistPath, logPath }, serviceTarget, runtime, await endpointFromPlist(plist));
    process.stdout.write(`Baton service restarted: ${serviceTarget}\n`);
    return;
  }

  await bootoutService(serviceTarget, runtime);
  await rm(plistPath, { force: true });
  process.stdout.write(`Baton service uninstalled: ${plistPath}\n`);
}

export function renderLaunchdPlist(input: {
  commandPath: string;
  entryPath: string;
  config: DaemonConfig;
  logPath: string;
}): string {
  const programArguments = [
    input.commandPath,
    input.entryPath,
    '--port',
    String(input.config.port),
    '--data',
    input.config.dataDir,
  ];
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>${SERVICE_LABEL}</string>
    <key>ProgramArguments</key>
    <array>${programArguments.map((argument) => `\n        <string>${escapeXml(argument)}</string>`).join('')}
    </array>
    <key>RunAtLoad</key>
    <true/>
    <key>KeepAlive</key>
    <true/>
    <key>ProcessType</key>
    <string>Background</string>
    <key>StandardOutPath</key>
    <string>${escapeXml(input.logPath)}</string>
    <key>StandardErrorPath</key>
    <string>${escapeXml(input.logPath)}</string>
</dict>
</plist>
`;
  return xml;
}

async function installService(input: {
  config: DaemonConfig;
  dependencies: ServiceDependencies;
  home: string;
  plistPath: string;
  logPath: string;
  domain: string;
  serviceTarget: string;
  runtime: ServiceRuntime;
}): Promise<void> {
  if (input.config.port === 0) {
    throw new ServiceError('a service requires a fixed port; --port 0 is only for foreground runs');
  }

  if (await plistExists(input.plistPath)) {
    throw new ServiceError(`Baton service is already installed: ${input.plistPath}`);
  }

  const endpoint = `http://127.0.0.1:${input.config.port}`;
  if (await isHealthy(endpoint, input.runtime.fetch)) {
    throw new ServiceError(`port ${input.config.port} is already served by a healthy Baton process; stop it before installing the service`);
  }

  const entryPath = await resolveEntryPath(input.dependencies.entryPath);
  const commandPath = input.dependencies.commandPath ?? process.execPath;
  await mkdir(dirname(input.logPath), { recursive: true });
  await mkdir(dirname(input.plistPath), { recursive: true });
  await writeFile(
    input.plistPath,
    renderLaunchdPlist({
      commandPath,
      entryPath,
      config: input.config,
      logPath: input.logPath,
    }),
    { mode: 0o600 },
  );

  try {
    await bootstrapService(input.plistPath, input.runtime);
  } catch (error) {
    await rm(input.plistPath, { force: true });
    throw error;
  }
  await waitForService(
    { plistPath: input.plistPath, logPath: input.logPath },
    input.serviceTarget,
    input.runtime,
    endpoint,
  );
  process.stdout.write(`Baton service installed and started: ${input.serviceTarget}\n`);
}

async function readServiceState(input: {
  plistPath: string;
  logPath: string;
  serviceTarget: string;
  runtime: ServiceRuntime;
}): Promise<ServiceState> {
  const plist = await readPlist(input.plistPath);
  if (!plist) {
    return {
      installed: false,
      loaded: false,
      running: false,
      plistPath: input.plistPath,
      logPath: input.logPath,
    };
  }

  const endpoint = await endpointFromPlist(plist);
  let loaded = false;
  try {
    await input.runtime.exec('launchctl', ['print', input.serviceTarget]);
    loaded = true;
  } catch {
    loaded = false;
  }

  let running = false;
  if (loaded) {
    const { stdout } = await input.runtime.exec('launchctl', ['print', input.serviceTarget]);
    running = /(^|\n)\s*"state" = "running";/.test(stdout) && /(^|\n)\s*"pid" = \d+;/.test(stdout);
  }

  const healthy = endpoint ? await isHealthy(endpoint, input.runtime.fetch) : undefined;
  return {
    installed: true,
    loaded,
    running,
    endpoint,
    healthy,
    plistPath: input.plistPath,
    logPath: input.logPath,
  };
}

async function startService(
  serviceTarget: string,
  plistPath: string,
  runtime: ServiceRuntime,
): Promise<void> {
  const loaded = await runtime.exec('launchctl', ['print', serviceTarget])
    .then(() => true)
    .catch(() => false);
  if (loaded) {
    await runtime.exec('launchctl', ['kickstart', '-k', serviceTarget]);
    return;
  }
  await bootstrapService(plistPath, runtime);
}

async function bootstrapService(plistPath: string, runtime: ServiceRuntime): Promise<void> {
  const domain = `gui/${runtime.uid ?? ''}`;
  await runtime.exec('launchctl', ['bootstrap', domain, plistPath]);
}

async function bootoutService(serviceTarget: string, runtime: ServiceRuntime): Promise<void> {
  await runtime.exec('launchctl', ['bootout', serviceTarget]).catch((error: unknown) => {
    if (!isMissingServiceError(error)) throw error;
  });
}

async function waitForService(
  paths: { plistPath: string; logPath: string },
  serviceTarget: string,
  runtime: ServiceRuntime,
  endpoint?: string,
): Promise<void> {
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const state = await readServiceState({ ...paths, serviceTarget, runtime });
    if (state.running && (!endpoint || (await isHealthy(endpoint, runtime.fetch)))) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new ServiceError(`Baton service did not become healthy within ${START_TIMEOUT_MS}ms; check ${join(homedir(), 'Library', 'Logs', 'baton.log')}`);
}

async function readPlist(plistPath: string): Promise<LaunchdPlist | undefined> {
  if (!(await plistExists(plistPath))) return undefined;
  const { stdout } = await exec('plutil', ['-convert', 'json', '-o', '-', plistPath]);
  return JSON.parse(stdout) as LaunchdPlist;
}

async function endpointFromPlist(plist: LaunchdPlist): Promise<string | undefined> {
  const arguments_ = plist.ProgramArguments ?? [];
  const portIndex = arguments_.indexOf('--port');
  const port = portIndex >= 0 ? Number(arguments_[portIndex + 1]) : undefined;
  if (port === undefined || !Number.isInteger(port) || port <= 0 || port > 65535) return undefined;
  return `http://127.0.0.1:${port}`;
}

async function plistExists(plistPath: string): Promise<boolean> {
  return await realpath(plistPath).then(() => true, () => false);
}

async function resolveEntryPath(entryPath?: string): Promise<string> {
  const rawEntryPath = entryPath ?? process.argv[1];
  if (!rawEntryPath || !isAbsolute(rawEntryPath)) {
    throw new ServiceError('cannot determine the installed Baton entry point');
  }
  return await realpath(rawEntryPath);
}

async function isHealthy(endpoint: string, fetchImpl?: typeof fetch): Promise<boolean> {
  try {
    const response = await (fetchImpl ?? fetch)(`${endpoint}/healthz`, {
      signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS),
    });
    await response.body?.cancel();
    return response.ok;
  } catch {
    return false;
  }
}

function isMissingServiceError(error: unknown): boolean {
  const code = (error as { code?: number | string } | null)?.code;
  return code === 3 || code === 'ENOENT';
}

function formatServiceState(state: ServiceState): string {
  const lines = [
    `installed: ${state.installed ? 'yes' : 'no'}`,
    `loaded: ${state.loaded ? 'yes' : 'no'}`,
    `running: ${state.running ? 'yes' : 'no'}`,
  ];
  if (state.endpoint) lines.push(`endpoint: ${state.endpoint}`);
  if (state.healthy !== undefined) lines.push(`healthy: ${state.healthy ? 'yes' : 'no'}`);
  lines.push(`plist: ${state.plistPath}`);
  lines.push(`log: ${state.logPath}`);
  return `${lines.join('\n')}\n`;
}

function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}
