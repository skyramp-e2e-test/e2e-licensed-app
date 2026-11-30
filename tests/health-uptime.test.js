'use strict';

const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const Module = require('node:module');
const path = require('node:path');

// Loads src/server.js in this process with the built-in test licence. Its express app is captured
// instead of listening on a port, so requests are dispatched to it directly, with no network.
function loadApp() {
  const expressPath = require.resolve('express');
  const realExpress = require(expressPath);
  let captured;
  function capturingExpress(...args) {
    const app = realExpress(...args);
    app.listen = () => {
      captured = app;
    };
    return app;
  }
  Object.assign(capturingExpress, realExpress);
  const stub = new Module(expressPath);
  stub.filename = expressPath;
  stub.loaded = true;
  stub.exports = capturingExpress;
  require.cache[expressPath] = stub;

  const savedKey = process.env.APP_LICENCE_KEY;
  delete process.env.APP_LICENCE_KEY;
  const savedLog = console.log;
  console.log = () => {};
  try {
    require(path.join(__dirname, '..', 'src', 'server.js'));
  } finally {
    console.log = savedLog;
    if (savedKey !== undefined) process.env.APP_LICENCE_KEY = savedKey;
    delete require.cache[expressPath];
  }
  assert.ok(captured, 'src/server.js starts its express app');
  return captured;
}

// Sends GET <url> to the app in-process and resolves with its status, headers and parsed JSON body.
function get(app, url) {
  return new Promise((resolve, reject) => {
    const req = new http.IncomingMessage(null);
    req.method = 'GET';
    req.url = url;
    req.headers = {};
    const res = new http.ServerResponse(req);
    const chunks = [];
    res.write = (chunk) => {
      chunks.push(Buffer.from(chunk));
      return true;
    };
    res.end = (chunk) => {
      if (chunk) chunks.push(Buffer.from(chunk));
      const text = Buffer.concat(chunks).toString('utf8');
      resolve({
        status: res.statusCode,
        contentType: res.getHeader('content-type'),
        body: JSON.parse(text),
      });
    };
    app.handle(req, res, (err) => reject(err || new Error(`no route answered GET ${url}`)));
  });
}

let app;
before(() => {
  app = loadApp();
});

test('GET /health reports uptimeSeconds as a whole, non-negative number of seconds', async () => {
  const res = await get(app, '/health');
  assert.equal(res.status, 200);
  assert.match(res.contentType, /^application\/json/);
  const body = res.body;
  assert.equal(typeof body.uptimeSeconds, 'number');
  assert.ok(Number.isInteger(body.uptimeSeconds), `uptimeSeconds ${body.uptimeSeconds} is a whole number`);
  assert.ok(body.uptimeSeconds >= 0, `uptimeSeconds ${body.uptimeSeconds} is not negative`);
});

test('GET /health uptimeSeconds grows with the process and matches /api/status', async (t) => {
  // The process clock is advanced by 2.2 s between the two /health calls instead of waiting for it.
  let now = process.uptime();
  t.mock.method(process, 'uptime', () => now);
  const a = (await get(app, '/health')).body;
  now += 2.2;
  const b = (await get(app, '/health')).body;
  const c = (await get(app, '/api/status')).body;
  const grown = b.uptimeSeconds - a.uptimeSeconds;
  assert.ok(grown >= 1 && grown <= 4, `uptimeSeconds grew by ${grown} over 2.2 s (expected 1 to 4)`);
  assert.ok(
    Math.abs(c.uptimeSeconds - b.uptimeSeconds) <= 1,
    `/api/status uptimeSeconds ${c.uptimeSeconds} is within 1 of /health ${b.uptimeSeconds}`,
  );
});

test('GET /health keeps status "ok" and adds no field besides uptimeSeconds', async () => {
  const res = await get(app, '/health');
  assert.equal(res.status, 200);
  const body = res.body;
  assert.equal(body.status, 'ok');
  assert.deepEqual(Object.keys(body).sort(), ['status', 'uptimeSeconds']);
});
