#!/usr/bin/env node
import { runDaemon, installSignalHandlers } from './daemon.js';
import { parseCli, resolveConfig, UsageError } from './config.js';
import { runServiceCommand, ServiceError } from './service.js';

const HELP_TEXT = `Baton — a single-machine task management daemon for AI coding agents.

usage: baton [--port N] [--data DIR]
       baton service install|status|start|stop|restart|uninstall

  baton              start the daemon in the foreground
  baton service ...  manage the macOS user service
  --port N           listen on port N (0 = random)      [env: BATON_PORT]
  --data DIR         store data.db under DIR (absolute) [env: BATON_DATA_DIR]

Configuration: ~/.baton/config.toml (port, data_dir). See the repository
README for MCP client setup, the HTTP API, and usage examples.`;

/**
 * Entrypoint: bare `baton` runs the daemon in the foreground; `baton service`
 * manages the macOS user service.
 */
async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  if (argv.includes('--help') || argv.includes('-h')) {
    process.stdout.write(`${HELP_TEXT}\n`);
    return; // exit 0; no server is started
  }
  const invocation = parseCli();
  if (invocation.command.kind === 'service') {
    await runServiceCommand(invocation.command.action, resolveConfig(invocation));
    return;
  }
  const daemon = await runDaemon(resolveConfig(invocation));
  installSignalHandlers(daemon);
}

main().catch((err) => {
  if (err instanceof UsageError) {
    process.stderr.write(`baton: ${err.message}\n`);
  } else if (err instanceof ServiceError) {
    process.stderr.write(`baton service: ${err.message}\n`);
  } else {
    process.stderr.write(`baton: failed to start: ${(err as Error)?.stack ?? err}\n`);
  }
  process.exit(1);
});
