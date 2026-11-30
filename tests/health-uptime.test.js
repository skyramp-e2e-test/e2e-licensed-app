'use strict';

const { test, before, mock } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

let app;

// Load src/server.js in this process with express wrapped so the app it builds is kept and
// app.listen opens no port; requests are then dispatched straight into the Express app.
before(() => {
  const expressPath = require.resolve('express');
  const realExpress = require(expressPath);
  const wrapped = Object.assign((...args) => {
    app = realExpress(...args);
    app.listen = (port, callback) => callback && callback();
    return app;
  }, realExpress);
  require.cache[expressPath].exports = wrapped;

  const savedKey = process.env.APP_LICENCE_KEY;
  delete process.env.APP_LICENCE_KEY;
  const silence = mock.method(console, 'log', () => {});
  try {
    require(path.join(__dirname, '..', 'src', 'server.js'));
  } finally {
    silence.mock.restore();
    require.cache[expressPath].exports = realExpress;
    if (savedKey !== undefined) process.env.APP_LICENCE_KEY = savedKey;
  }
  assert.ok(app, 'src/server.js built an Express app');
});

function get(url) {
  return new Promise((resolve, reject) => {
    const req = Object.create(app.request);
    Object.assign(req, { method: 'GET', url, originalUrl: url, headers: {} });
    const res = Object.create(app.response);
    const headers = {};
    Object.assign(res, {
      req,
      statusCode: 200,
      setHeader: (name, value) => { headers[name.toLowerCase()] = value; },
      getHeader: (name) => headers[name.toLowerCase()],
      removeHeader: (name) => { delete headers[name.toLowerCase()]; },
      end: (chunk) => {
        resolve({ status: res.statusCode, headers, body: JSON.parse(String(chunk)) });
      },
    });
    req.res = res;
    res.locals = {};
    app.handle(req, res, (err) => reject(err || new Error(`no route answered ${url}`)));
  });
}

test('GET /health answers 200 JSON with a whole, non-negative uptimeSeconds', async () => {
  const res = await get('/health');
  assert.equal(res.status, 200);
  assert.match(res.headers['content-type'], /^application\/json/);
  assert.equal(typeof res.body.uptimeSeconds, 'number');
  assert.ok(Number.isInteger(res.body.uptimeSeconds), `uptimeSeconds ${res.body.uptimeSeconds} is a whole number`);
  assert.ok(res.body.uptimeSeconds >= 0, `uptimeSeconds ${res.body.uptimeSeconds} is not negative`);
});

test('GET /health uptimeSeconds grows while the server keeps running', async (t) => {
  // The process clock stands in for the 2.6 s between readings: 0.2 s at the first, 2.8 s at the second.
  const readings = [0.2, 2.8];
  t.mock.method(process, 'uptime', () => readings.shift());
  const first = (await get('/health')).body.uptimeSeconds;
  const second = (await get('/health')).body.uptimeSeconds;
  assert.ok(second >= first + 2, `second reading ${second} is at least 2 above the first ${first}`);
});

test('GET /health keeps status ok and adds only uptimeSeconds', async () => {
  const { body } = await get('/health');
  assert.equal(body.status, 'ok');
  assert.deepEqual(Object.keys(body).sort(), ['status', 'uptimeSeconds']);
});

test('GET /health uptimeSeconds agrees with GET /api/status', async (t) => {
  // A process uptime well past start, so both values are non-zero.
  t.mock.method(process, 'uptime', () => 2.4);
  const health = (await get('/health')).body;
  const apiStatus = (await get('/api/status')).body;
  assert.ok(health.uptimeSeconds >= 2, `uptime ${health.uptimeSeconds} is non-zero before comparing`);
  assert.ok(
    Math.abs(health.uptimeSeconds - apiStatus.uptimeSeconds) <= 1,
    `/health ${health.uptimeSeconds} and /api/status ${apiStatus.uptimeSeconds} differ by at most 1`,
  );
});
