'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');

const SERVER_PATH = path.join(__dirname, '..', 'src', 'server.js');
const EXPRESS_PATH = require.resolve('express', { paths: [path.dirname(SERVER_PATH)] });

let app;
let savedLicenceKey;

// Loads src/server.js in this process with app.listen made a no-op, so its routes are
// reached through Express's own request handling without opening a port.
before(() => {
  savedLicenceKey = process.env.APP_LICENCE_KEY;
  // Without APP_LICENCE_KEY the server starts on its built-in test licence.
  delete process.env.APP_LICENCE_KEY;
  const realExpress = require(EXPRESS_PATH);
  const wrapped = Object.assign((...args) => {
    app = realExpress(...args);
    app.listen = () => {};
    return app;
  }, realExpress);
  require.cache[EXPRESS_PATH].exports = wrapped;
  try {
    require(SERVER_PATH);
  } finally {
    require.cache[EXPRESS_PATH].exports = realExpress;
  }
  assert.ok(app, 'src/server.js created an Express app');
});

after(() => {
  if (savedLicenceKey !== undefined) process.env.APP_LICENCE_KEY = savedLicenceKey;
});

function get(url) {
  return new Promise((resolve, reject) => {
    const req = new http.IncomingMessage(new net.Socket());
    req.method = 'GET';
    req.url = url;
    req.headers = {};
    const res = new http.ServerResponse(req);
    res.end = (chunk) => {
      resolve({
        status: res.statusCode,
        contentType: res.getHeader('content-type'),
        body: JSON.parse(Buffer.from(chunk).toString('utf8')),
      });
      return res;
    };
    app.handle(req, res, reject);
  });
}

test('GET /health answers 200 JSON with a whole, non-negative uptimeSeconds', async () => {
  const res = await get('/health');
  assert.equal(res.status, 200);
  assert.match(res.contentType, /^application\/json\b/);
  const body = res.body;
  assert.equal(typeof body.uptimeSeconds, 'number');
  assert.equal(Number.isInteger(body.uptimeSeconds), true);
  assert.ok(body.uptimeSeconds >= 0, `uptimeSeconds ${body.uptimeSeconds} is >= 0`);
});

test('GET /health keeps status "ok" and adds only uptimeSeconds', async () => {
  const body = (await get('/health')).body;
  assert.equal(body.status, 'ok');
  assert.deepEqual(Object.keys(body).sort(), ['status', 'uptimeSeconds']);
});

test('GET /health uptimeSeconds grows over time and agrees with GET /api/status', async (t) => {
  const u1 = (await get('/health')).body.uptimeSeconds;
  // Advance the process clock by 2.2 s instead of sleeping: the process now reports 2.2 s more uptime.
  const realUptime = process.uptime.bind(process);
  t.mock.method(process, 'uptime', () => realUptime() + 2.2);
  const u2 = (await get('/health')).body.uptimeSeconds;
  const status = (await get('/api/status')).body;
  assert.ok(u2 >= u1 + 1, `second uptimeSeconds ${u2} is at least ${u1} + 1`);
  assert.ok(
    Math.abs(u2 - status.uptimeSeconds) <= 1,
    `/health uptimeSeconds ${u2} is within 1 of /api/status uptimeSeconds ${status.uptimeSeconds}`,
  );
});
