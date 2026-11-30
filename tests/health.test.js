'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const net = require('node:net');

const PORT = 3917;

test('GET /health reports the service as healthy', async (t) => {
  const server = spawn(process.execPath, [path.join(__dirname, '..', 'src', 'server.js')], {
    env: { ...process.env, PORT: String(PORT) },
    stdio: 'ignore',
  });
  t.after(() => server.kill());
  let res;
  for (let i = 0; i < 50 && !res; i++) {
    try {
      res = await fetch(`http://127.0.0.1:${PORT}/health`);
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  assert.ok(res, 'the server answers');
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { status: 'healthy' });
});

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

async function startServer(t) {
  const port = await freePort();
  const env = { ...process.env, PORT: String(port) };
  delete env.APP_LICENCE_KEY;
  const server = spawn(process.execPath, [path.join(__dirname, '..', 'src', 'server.js')], {
    env,
    stdio: 'ignore',
  });
  t.after(() => server.kill());
  const base = `http://127.0.0.1:${port}`;
  let res;
  for (let i = 0; i < 50 && !res; i++) {
    try {
      res = await fetch(`${base}/health`);
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  assert.ok(res, 'the server answers');
  return { base, first: res };
}

test('GET /health reports status ok and a whole, non-negative uptimeSeconds', { timeout: 15000 }, async (t) => {
  const { first: res } = await startServer(t);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /^application\/json/);
  const body = await res.json();
  assert.equal(body.status, 'ok');
  assert.equal(typeof body.uptimeSeconds, 'number');
  assert.ok(Number.isInteger(body.uptimeSeconds), `uptimeSeconds is an integer: ${body.uptimeSeconds}`);
  assert.ok(body.uptimeSeconds >= 0, `uptimeSeconds is non-negative: ${body.uptimeSeconds}`);
  assert.deepEqual(Object.keys(body).sort(), ['status', 'uptimeSeconds']);
});

test('GET /health uptimeSeconds is process uptime: grows over time and matches GET /api/status', { timeout: 15000 }, async (t) => {
  const { base, first } = await startServer(t);
  const u1 = (await first.json()).uptimeSeconds;
  assert.ok(u1 <= 10, `uptime right after start-up is small: ${u1}`);
  // Poll /health until its uptime has moved on by 2 s, or until 4.4 s (twice the planned 2.2 s) have passed.
  const deadline = Date.now() + 4400;
  let u2 = u1;
  while (u2 - u1 < 2 && Date.now() < deadline) {
    u2 = (await (await fetch(`${base}/health`)).json()).uptimeSeconds;
  }
  assert.ok(u2 - u1 >= 2, `uptime grew by at least 2 s: ${u1} -> ${u2}`);
  assert.ok(u2 - u1 <= 4, `uptime grew by at most 4 s: ${u1} -> ${u2}`);
  const health = await (await fetch(`${base}/health`)).json();
  const status = await (await fetch(`${base}/api/status`)).json();
  assert.ok(
    Math.abs(health.uptimeSeconds - status.uptimeSeconds) <= 1,
    `/health ${health.uptimeSeconds} and /api/status ${status.uptimeSeconds} agree within 1 s`,
  );
});
