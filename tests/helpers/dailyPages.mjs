import { once } from 'node:events';
import { createServer } from 'node:http';

// Local, deterministic pages; no remote sites, login state or mocked extension APIs.
export async function dailyPages() {
  const requests = new Map();
  const server = createServer((request, response) => {
    const path = new URL(request.url, 'http://localhost').pathname;
    requests.set(path, (requests.get(path) || 0) + 1);
    if (path === '/daily/redirect') {
      response.writeHead(302, { Location: '/daily/redirected' }).end();
      return;
    }
    if (path === '/favicon.ico') { response.writeHead(204).end(); return; }
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.setHeader('Cache-Control', 'no-store');
    const name = path.replace(/[^a-z0-9/-]/gi, '').split('/').at(-1);
    const html = `<!doctype html><meta charset="utf-8"><title>Daily ${name}</title>
      <style>body {font:20px sans-serif;padding:30px} a,button {display:block;margin:16px;padding:12px}</style>
      <h1>Daily ${name}</h1>
      <a id="same" href="/daily/next">Navigate in this tab</a>
      <a id="popup" href="/daily/popup" target="_blank" rel="opener">Open child tab</a>
      <a id="background" href="/daily/background">Open background with middle click</a>
      <a id="noopener" href="/daily/noopener" target="_blank" rel="noopener">Open without opener</a>
      <a id="redirect" href="/daily/redirect">Redirect</a>
      <button id="title" onclick="document.title='Daily updated'">Change title</button>
      <button id="spa" onclick="history.pushState({},'', '/daily/spa');document.title='Daily spa'">SPA navigation</button>
      <button id="hash" onclick="location.hash='section';document.title='Daily hash'">Hash navigation</button>
      <a id="slow" href="/daily/slow">Slow page</a>`;
    if (path === '/daily/slow') {
      // Send headers and an incomplete document so the test can close during loading.
      response.write(html);
      const timer = setTimeout(() => response.end('<!-- finished -->'), 10_000);
      response.on('close', () => clearTimeout(timer));
    } else response.end(html);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  return {
    origin,
    url: name => `${origin}/daily/${name}`,
    count: name => requests.get(`/daily/${name}`) || 0,
    async close() {
      const closed = new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
      server.closeAllConnections();
      await closed;
    },
  };
}
