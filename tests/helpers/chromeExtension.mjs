import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const extension = fileURLToPath(new URL('../../dist', import.meta.url));

export async function until(check, description, timeout = 10_000) {
  const deadline = Date.now() + timeout;
  do {
    const result = await check();
    if (result) return result;
    await delay(50);
  } while (Date.now() < deadline);
  throw new Error(`Timed out waiting for ${description}`);
}

export async function launchExtension(executable, profile, extraArgs = [], { headless = true } = {}) {
  const portPath = join(profile, 'DevToolsActivePort');
  await rm(portPath, { force: true });
  const child = spawn(executable, [...(headless ? ['--headless=new'] : []), '--no-first-run', '--no-default-browser-check',
    '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    `--disable-extensions-except=${extension}`, `--load-extension=${extension}`, ...extraArgs],
  { stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', data => { stderr = (stderr + data).slice(-3000); });
  const exited = once(child, 'exit');
  void exited.catch(() => {});
  const pending = new Map();
  let socket;
  let sequence = 0;

  function cdp(method, params = {}, sessionId) {
    return new Promise((resolve, reject) => {
      if (socket?.readyState !== WebSocket.OPEN) return reject(new Error('Chrome debugger is disconnected'));
      const id = ++sequence;
      const timeout = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Chrome did not respond to ${method}`));
      }, 5000);
      pending.set(id, (result, error) => {
        clearTimeout(timeout);
        if (error) reject(new Error(error.message));
        else resolve(result);
      });
      socket.send(JSON.stringify({ id, method, params, sessionId }));
    });
  }

  async function close({ graceful = true, shutdownTimeout = 3000, terminateGracefully = false } = {}) {
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      if (graceful) {
        const requested = cdp('Browser.close').catch(() => {});
        await Promise.race([Promise.all([requested, exited]), delay(shutdownTimeout, null, { ref: false })]);
      }
      if (terminateGracefully && child.exitCode === null && child.signalCode === null) {
        child.kill('SIGTERM');
        await Promise.race([exited, delay(shutdownTimeout, null, { ref: false })]);
      }
      if (child.exitCode === null && child.signalCode === null) {
        child.kill('SIGKILL');
        await exited;
        if (graceful) throw new Error('Browser did not exit cleanly');
      }
    }
    socket?.close();
  }

  async function attach(targetId) {
    const { sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true });
    return {
      targetId,
      cdp: (method, params) => cdp(method, params, sessionId),
      async run(fn, ...args) {
        const reply = await cdp('Runtime.evaluate', {
          expression: `(${fn})(...${JSON.stringify(args)})`,
          awaitPromise: true,
          returnByValue: true,
        }, sessionId);
        if (reply.exceptionDetails) throw new Error(reply.result.description ?? reply.exceptionDetails.text);
        return reply.result.value;
      },
    };
  }

  try {
    const portFile = await Promise.race([
      until(() => readFile(portPath, 'utf8').catch(() => null), 'Chrome debugger'),
      exited.then(([code, signal]) => { throw new Error(`Browser exited (${code ?? signal}): ${stderr}`); }),
    ]);
    const [port, socketPath] = portFile.trim().split('\n');
    socket = new WebSocket(`ws://127.0.0.1:${port}${socketPath}`);
    await once(socket, 'open');
    socket.addEventListener('message', ({ data }) => {
      const { id, result, error } = JSON.parse(data);
      const handler = pending.get(id);
      pending.delete(id);
      handler?.(result, error);
    });
    socket.addEventListener('close', () => {
      for (const handler of pending.values()) handler(undefined, { message: 'Chrome debugger closed' });
      pending.clear();
    });
    const targets = async () => (await cdp('Target.getTargets')).targetInfos;
    const checkedWorkers = new Set();
    const worker = await until(async () => {
      const candidates = (await targets()).filter(target => target.type === 'service_worker' &&
        target.url.endsWith('/background.js') && !checkedWorkers.has(target.targetId));
      for (const target of candidates) {
        try {
          const candidate = await attach(target.targetId);
          const name = await candidate.run(() => globalThis.chrome?.runtime?.getManifest().name);
          if (name === 'TabSpace') return target;
          if (name) checkedWorkers.add(target.targetId);
        } catch {
          // The service worker target can be advertised before its context exists.
        }
      }
    }, 'TabSpace worker').catch(error => {
      throw new Error(`${error.message}\n${stderr}`);
    });
    const origin = worker.url.slice(0, worker.url.lastIndexOf('/'));
    return {
      cdp, close, attach, targets, worker, pid: child.pid,
      async page(path) {
        const url = `${origin}/${path}`;
        const existing = (await targets()).find(target => target.type === 'page' && target.url === url);
        const { targetId } = existing ?? await cdp('Target.createTarget', { url });
        const page = await attach(targetId);
        await until(() => page.run(() => Boolean(globalThis.chrome?.storage) &&
          document.readyState === 'complete').catch(() => false), path);
        return page;
      },
    };
  } catch (error) {
    await close({ graceful: false });
    throw error;
  }
}
