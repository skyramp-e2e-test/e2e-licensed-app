'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const express = require('express');

let app;
const originalListen = express.application.listen;
const savedEnv = { PORT: process.env.PORT, APP_LICENCE_KEY: process.env.APP_LICENCE_KEY };

// Load src/server.js in this process and keep its Express app instead of letting it open a port:
// requests are dispatched straight into the app, with no network.
before(() => {
  process.env.APP_LICENCE_KEY = '';
  express.application.listen = function captureApp() {
    app = this;
  };
  require(path.join(__dirname, '..', 'src', 'server.js'));
  assert.ok(app, 'src/server.js created its Express app');
});

after(() => {
  express.application.listen = originalListen;
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

function request(route) {
  return new Promise((resolve, reject) => {
    const headers = {};
    const req = { method: 'GET', url: route, originalUrl: route, headers: {} };
    const res = {
      statusCode: 200,
      setHeader(name, value) {
        headers[name.toLowerCase()] = value;
      },
      getHeader(name) {
        return headers[name.toLowerCase()];
      },
      removeHeader(name) {
        delete headers[name.toLowerCase()];
      },
      end(body) {
        resolve({ status: this.statusCode, headers, body: body === undefined ? '' : String(body) });
      },
    };
    app.handle(req, res, (err) => reject(err || new Error(`no route answered ${route}`)));
  });
}

async function getJson(route) {
  const res = await request(route);
  assert.equal(res.status, 200);
  assert.match(res.headers['content-type'], /application\/json/);
  return JSON.parse(res.body);
}

test('GET /health reports uptimeSeconds as a whole, non-negative number of seconds', async () => {
  const body = await getJson('/health');
  assert.ok('uptimeSeconds' in body, 'body has uptimeSeconds');
  assert.equal(typeof body.uptimeSeconds, 'number');
  assert.ok(Number.isInteger(body.uptimeSeconds), `uptimeSeconds ${body.uptimeSeconds} is an integer`);
  assert.ok(body.uptimeSeconds >= 0, `uptimeSeconds ${body.uptimeSeconds} is >= 0`);
});

test('GET /health still reports status ok and no fields beyond status and uptimeSeconds', async () => {
  const body = await getJson('/health');
  assert.equal(body.status, 'ok');
  assert.deepEqual(Object.keys(body).sort(), ['status', 'uptimeSeconds']);
});

test('GET /health uptimeSeconds grows with the time the process has been running', async () => {
  const u1 = (await getJson('/health')).uptimeSeconds;
  assert.ok(u1 <= 10, `first reading ${u1} is small for a just-started process`);
  // The elapsed time is what this case measures, so the wait is the input, not a sync point.
  await new Promise((resolve) => setTimeout(resolve, 2500));
  const u2 = (await getJson('/health')).uptimeSeconds;
  const delta = u2 - u1;
  assert.ok(delta >= 2 && delta <= 4, `uptimeSeconds grew by ${delta} over ~2.5 s (expected 2..4)`);
});

test('GET /health uptimeSeconds agrees with GET /api/status uptimeSeconds', async () => {
  const health = await getJson('/health');
  const status = await getJson('/api/status');
  assert.ok(
    Math.abs(health.uptimeSeconds - status.uptimeSeconds) <= 1,
    `/health ${health.uptimeSeconds} vs /api/status ${status.uptimeSeconds} differ by at most 1`,
  );
});
