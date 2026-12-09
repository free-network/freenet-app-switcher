// Playwright global setup: spawn a throwaway freenet node connected to mainnet,
// on free ports and in a temp dir, so the user's own node is never touched.
import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { APPS } from './apps.mjs';
import { build } from '../build.mjs';

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

async function waitFor(what, timeoutMs, check) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    try {
      if (await check()) return;
    } catch (e) {
      if (e.fatal) throw e;
      last = e;
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`timed out after ${timeoutMs / 1000}s waiting for ${what}${last ? `: ${last.message}` : ''}`);
}

export default async function globalSetup() {
  await build();
  const dir = await mkdtemp(path.join(tmpdir(), 'fas-node-'));
  const dirs = Object.fromEntries(['config', 'data', 'log'].map((d) => [d, path.join(dir, d)]));
  await Promise.all(Object.values(dirs).map((d) => mkdir(d)));
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const logFile = path.join(dir, 'node.log');
  const bin = process.env.FREENET_BIN || 'freenet';

  const child = spawn(bin, [
    'network',
    '--ws-api-port', String(port),
    '--network-port', '0',
    '--config-dir', dirs.config,
    '--data-dir', dirs.data,
    '--log-dir', dirs.log,
    '--disable-auto-update',
  ], { stdio: ['ignore', 'pipe', 'pipe'] });
  const log = createWriteStream(logFile);
  child.stdout.pipe(log);
  child.stderr.pipe(log);
  let exited = null;
  child.on('error', (e) => (exited = `failed to start ${bin}: ${e.message}`));
  child.on('exit', (code, sig) => (exited = `exited with ${sig ?? code}`));
  const alive = () => {
    if (exited) throw Object.assign(new Error(`freenet node ${exited}; log: ${logFile}`), { fatal: true });
  };

  const stop = async () => {
    if (!exited) {
      const done = new Promise((r) => child.once('exit', r));
      child.kill('SIGTERM');
      const t = setTimeout(() => child.kill('SIGKILL'), 15_000);
      await done;
      clearTimeout(t);
    }
    if (process.env.KEEP_NODE_DIR) console.log(`freenet node dir kept: ${dir}`);
    else await rm(dir, { recursive: true, force: true });
  };

  try {
    await waitFor('the node HTTP API', 60_000, async () => {
      alive();
      return (await fetch(`${origin}/v1/version`)).ok;
    });
    // Fetch every test app from mainnet once, so tests don't race the network.
    for (const [name, id] of Object.entries(APPS)) {
      await waitFor(`app ${name} (${id}) from mainnet`, 240_000, async () => {
        alive();
        const res = await fetch(`${origin}/v1/contract/web/${id}/?__sandbox=1`, {
          headers: { 'sec-fetch-dest': 'iframe' },
        });
        return res.ok;
      });
    }
  } catch (e) {
    console.error(`freenet node setup failed; log: ${logFile}`);
    process.env.KEEP_NODE_DIR = '1';
    await stop();
    throw e;
  }

  process.env.FREENET_GATEWAY = origin;
  return stop;
}
