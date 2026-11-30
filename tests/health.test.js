'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');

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
