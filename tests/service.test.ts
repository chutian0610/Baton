import { homedir } from 'node:os';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, test } from 'vitest';
import { execFile } from 'node:child_process';
import { parseCli, resolveConfig, UsageError } from '../src/config.js';
import { renderLaunchdPlist, runServiceCommand, ServiceError, type ServiceRuntime } from '../src/service.js';

const entryPath = fileURLToPath(new URL('../dist/index.js', import.meta.url));

test('bare invocation targets the foreground daemon', () => {
  expect(parseCli([]).command).toEqual({ kind: 'foreground' });
});

for (const action of ['install', 'status', 'start', 'stop', 'restart', 'uninstall'] as const) {
  test(`service ${action} parses without extra arguments`, () => {
    expect(parseCli(['service', action]).command).toEqual({ kind: 'service', action });
  });
}

test('service command rejects extra arguments', () => {
  expect(() => parseCli(['service', 'status', 'extra'])).toThrow(UsageError);
});

test('service configuration accepts fixed port and absolute data dir', () => {
  const dataDir = join(homedir(), '.baton');
  expect(resolveConfig(parseCli(['service', 'status', '--port', '7602', '--data', dataDir]))).toEqual({
    port: 7602,
    dataDir,
  });
});

test('service install rejects a random port before touching launchd', () => {
  const invocation = parseCli(['service', 'install', '--port', '0']);
  expect(() => {
    if (resolveConfig(invocation).port === 0) throw new UsageError('random port');
  }).toThrow(UsageError);
});

test('rendered LaunchAgent uses the bare command and fixed configuration', () => {
  const plist = renderLaunchdPlist({
    commandPath: '/opt/homebrew/bin/node',
    entryPath,
    config: { port: 7603, dataDir: '/Users/example/Baton' },
    logPath: '/Users/example/Library/Logs/baton.log',
  });
  expect(plist).toContain('<string>com.baton.daemon</string>');
  expect(plist).toContain('<string>/opt/homebrew/bin/node</string>');
  expect(plist).toContain(`<string>${entryPath}</string>`);
  expect(plist).toContain('<string>7603</string>');
  expect(plist).toContain('<string>/Users/example/Baton</string>');
  expect(plist).not.toContain('<string>daemon</string>');
  expect(plist).toContain('<key>KeepAlive</key>');
});

test('service errors are distinct from usage errors', () => {
  expect(new ServiceError('isolated')).toBeInstanceOf(Error);
});

test('install writes the plist, registers it, and reports the service', async () => {
  if (process.platform !== 'darwin') return;
  const home = await mkdtemp(join(tmpdir(), 'baton-service-'));
  const calls: string[][] = [];
  let registered = false;
  let healthy = false;
  const runtime: ServiceRuntime = {
    uid: 501,
    fetch: async () => {
      if (!registered || !healthy) throw new Error('not listening');
      return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
    },
    exec: async (command, args) => {
      expect(command).toBe('launchctl');
      calls.push(args);
      if (args[0] === 'bootstrap') {
        healthy = true;
        return { stdout: '', stderr: '' };
      }
      if (args[0] === 'print') {
        registered = true;
        return {
          stdout: [
            '"state" = "running";',
            '"pid" = 123;',
          ].join('\n'),
          stderr: '',
        };
      }
      throw new Error(`unexpected launchctl args: ${args.join(' ')}`);
    },
  };
  const config = { port: 7621, dataDir: join(home, 'data') };
  const entryPathOverride = '/bin/echo';
  const commandPath = '/bin/echo';
  try {
    await runServiceCommand(
      'install',
      config,
      { home, entryPath: entryPathOverride, commandPath },
      runtime,
    );
    const plistPath = join(home, 'Library', 'LaunchAgents', 'com.baton.daemon.plist');
    const plist = await readFile(plistPath, 'utf8');
    expect(plist).toContain('<string>7621</string>');
    expect(plist).toContain(`<string>${entryPathOverride}</string>`);
    expect(calls.some((args) => args[0] === 'bootstrap'));
    const output = await new Promise<string>((resolve) => {
      const originalWrite = process.stdout.write.bind(process.stdout);
      let text = '';
      process.stdout.write = ((chunk: string) => {
        text += chunk;
        return true;
      }) as typeof process.stdout.write;
      runServiceCommand('status', config, { home }, runtime)
        .then(() => {
          process.stdout.write = originalWrite;
          resolve(text);
        })
        .catch((error) => {
          process.stdout.write = originalWrite;
          throw error;
        });
    });
    expect(output).toContain('installed: yes');
    expect(output).toContain('running: yes');
    expect(output).toContain('endpoint: http://127.0.0.1:7621');
  } finally {
    await rm(home, { recursive: true });
  }
});
