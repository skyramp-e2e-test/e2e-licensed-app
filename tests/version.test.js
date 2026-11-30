'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');

const PORT = 3918;
const pkg = require(path.join(__dirname, '..', 'package.json'));

test('GET /api/version answers with the package.json version as JSON, without a licence key', async (t) => {
  const server = spawn(process.execPath, [path.join(__dirname, '..', 'src', 'server.js')], {
    env: { ...process.env, PORT: String(PORT), APP_LICENCE_KEY: '' },
    stdio: 'ignore',
  });
  t.after(() => server.kill());
  let res;
  for (let i = 0; i < 50 && !res; i++) {
    try {
      res = await fetch(`http://127.0.0.1:${PORT}/api/version`);
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  assert.ok(res, 'the server answers');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /^application\/json/);
  const body = await res.json();
  assert.equal(typeof body.version, 'string');
  assert.deepEqual(body, { version: pkg.version });

  const again = await fetch(`http://127.0.0.1:${PORT}/api/version`);
  assert.equal(again.status, 200);
  assert.deepEqual(await again.json(), { version: pkg.version });
});
