import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export const root = fileURLToPath(new URL('../', import.meta.url));
export const read = (name) => readFileSync(name, 'utf8');
export const json = (name) => JSON.parse(read(name));
export const save = (name, value) =>
  writeFileSync(name, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
const bin = (pkg, file) => path.join(root, 'node_modules', '@knolo', pkg, 'bin', file);
const commands = {
  cli: bin('cli', 'knolo.mjs'),
  box: bin('box', 'knolo-box.mjs'),
  mcp: bin('mcp', 'knolo-mcp.mjs')
};

// Keep the publisher and reader independent of any real home or agent workspace.
export function sandbox(tag) {
  const parent = path.join(root, '.cut-witness');
  mkdirSync(parent, { recursive: true });
  const dir = mkdtempSync(path.join(parent, tag + '-'));
  const env = { HOME: dir, USERPROFILE: dir, TMPDIR: dir, TMP: dir, TEMP: dir };
  if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot;
  const options = { cwd: dir, env, windowsHide: true };
  function run(name, args) {
    const result = spawnSync(process.execPath, [commands[name], ...args], {
      ...options, encoding: 'utf8', timeout: 30_000, maxBuffer: 4_194_304
    });
    if (result.error) throw result.error;
    if (result.status !== 0) {
      throw new Error(name + ' ' + args.slice(0, 2).join(' ') + ' failed\n' +
        (result.stderr || result.stdout).slice(0, 1200));
    }
    return result.stdout.trim();
  }
  return {
    dir, options,
    file: (...parts) => path.join(dir, ...parts),
    cli: (...args) => run('cli', args),
    box: (...args) => run('box', args)
  };
}

// Single outstanding JSON-RPC call. Enforce a deadline even if the server exits silently.
export async function withReader(reader, config, fn) {
  const child = spawn(process.execPath, [commands.mcp, '--config', config], {
    ...reader.options, stdio: ['pipe', 'pipe', 'pipe']
  });
  let seq = 0;
  let stderr = '';
  let pending;
  let failed;
  const lines = createInterface({ input: child.stdout });
  function stop(error) {
    failed = error;
    pending?.reject(error);
  }
  child.stderr.on('data', data => { stderr = (stderr + data).slice(-900); });
  child.on('error', stop);
  child.stdin.on('error', stop);
  const done = once(child, 'close').catch(() => {});
  child.once('close', code => stop(new Error('MCP closed (' + code + ') ' + stderr)));
  lines.on('line', line => {
    try {
      const msg = JSON.parse(line);
      if (msg.id === undefined) return;
      if (msg.id !== pending?.id) throw new Error('Unexpected MCP response id');
      if (msg.error || msg.result?.isError) {
        throw new Error(JSON.stringify(msg.error ?? msg.result.content).slice(0, 600));
      }
      pending.resolve(msg.result);
    } catch (error) { stop(error); }
  });
  const write = message => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
  async function request(method, params) {
    if (failed) throw failed;
    if (pending) throw new Error('Only one MCP request may be active');
    const id = ++seq;
    const timer = setTimeout(() => stop(new Error('MCP timeout: ' + method)), 20_000);
    try {
      return await new Promise((resolve, reject) => {
        pending = { id, resolve, reject };
        write({ id, method, params });
      });
    } finally {
      clearTimeout(timer);
      pending = undefined;
    }
  }
  try {
    const protocolVersion = '2025-11-25';
    const init = await request('initialize', {
      protocolVersion, capabilities: {}, clientInfo: { name: 'cut-witness', version: '1.0.0' }
    });
    if (init.protocolVersion !== protocolVersion || init.serverInfo.name !== 'knolo') {
      throw new Error('Unexpected MCP handshake');
    }
    write({ method: 'notifications/initialized' });
    return await fn(async (name, args) => {
      const reply = await request('tools/call', { name, arguments: args });
      if (!reply.structuredContent) throw new Error('Missing structured response for ' + name);
      return reply.structuredContent;
    });
  } finally {
    child.stdin.end();
    const timer = setTimeout(() => child.kill(), 1000);
    await done;
    clearTimeout(timer);
    lines.close();
  }
}
