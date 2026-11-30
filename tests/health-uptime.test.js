'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const { Readable } = require('node:stream');

const serverPath = path.join(__dirname, '..', 'src', 'server.js');

// Loads src/server.js in this process on the built-in test licence, with express's app.listen
// replaced so no port is opened, and returns the app it built.
function loadApp() {
  const expressPath = require.resolve('express', { paths: [path.dirname(serverPath)] });
  const realExpress = require(expressPath);
  let app;
  const wrapped = Object.assign(function express(...args) {
    app = realExpress(...args);
    app.listen = () => ({ close() {} });
    return app;
  }, realExpress);
  require.cache[expressPath].exports = wrapped;
  delete process.env.APP_LICENCE_KEY;
  try {
    require(serverPath);
  } finally {
    require.cache[expressPath].exports = realExpress;
  }
  return app;
}

const app = loadApp();

// Sends a GET through the app's own request handler, without a socket.
function get(url) {
  return new Promise((resolve, reject) => {
    const req = Object.assign(new Readable({ read() { this.push(null); } }), {
      method: 'GET',
      url,
      headers: {},
      connection: {},
      socket: {},
    });
    const res = new http.ServerResponse(req);
    const chunks = [];
    res.write = (chunk) => {
      chunks.push(Buffer.from(chunk));
      return true;
    };
    res.end = (chunk) => {
      if (chunk) chunks.push(Buffer.from(chunk));
      resolve({
        status: res.statusCode,
        contentType: res.getHeader('content-type'),
        body: Buffer.concat(chunks).toString('utf8'),
      });
    };
    app.handle(req, res, reject);
  });
}

async function getJson(url) {
  const res = await get(url);
  assert.equal(res.status, 200);
  assert.match(res.contentType, /application\/json/);
  return JSON.parse(res.body);
}

test('GET /health reports uptime next to status and in step with /api/status', async (t) => {
  await t.test('uptimeSeconds is a non-negative whole number of seconds', async () => {
    const body = await getJson('/health');
    assert.equal(typeof body.uptimeSeconds, 'number');
    assert.ok(Number.isInteger(body.uptimeSeconds), `uptimeSeconds ${body.uptimeSeconds} is a whole number`);
    assert.ok(body.uptimeSeconds >= 0, `uptimeSeconds ${body.uptimeSeconds} is not negative`);
  });

  await t.test('status stays "ok" and uptimeSeconds is the only field added', async () => {
    const body = await getJson('/health');
    assert.equal(body.status, 'ok');
    assert.deepEqual(Object.keys(body).sort(), ['status', 'uptimeSeconds']);
  });

  await t.test('uptimeSeconds agrees with /api/status for the same process', async () => {
    const health = await getJson('/health');
    const status = await getJson('/api/status');
    assert.ok(
      Math.abs(health.uptimeSeconds - status.uptimeSeconds) <= 1,
      `/health ${health.uptimeSeconds} vs /api/status ${status.uptimeSeconds}`,
    );
  });
});

test('GET /health uptimeSeconds grows while the process runs', async () => {
  const u1 = (await getJson('/health')).uptimeSeconds;
  // The case is about elapsed time itself, so the test lets a known amount of time pass.
  await new Promise((resolve) => setTimeout(resolve, 2200));
  const u2 = (await getJson('/health')).uptimeSeconds;
  assert.ok(u1 < 60, `a fresh process reports ${u1} s of uptime`);
  assert.ok(u2 > u1, `second reading ${u2} is greater than first ${u1}`);
  assert.ok(u2 - u1 >= 1 && u2 - u1 <= 4, `uptime grew by ${u2 - u1} s over 2.2 s`);
});
