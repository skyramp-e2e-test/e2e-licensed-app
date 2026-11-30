'use strict';

const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const express = require('express');

let app;

// Load the real src/server.js in this process. Its app.listen is replaced so no port is opened:
// the app is kept and requests are handed to it directly.
before(() => {
  process.env.APP_LICENCE_KEY = '';
  const listen = express.application.listen;
  express.application.listen = function captureApp() {
    app = this;
    return undefined;
  };
  try {
    require(path.join(__dirname, '..', 'src', 'server.js'));
  } finally {
    express.application.listen = listen;
  }
  assert.ok(app, 'src/server.js created its Express app');
});

// Send one GET request through the app without a socket and collect what it answers.
function get(url) {
  return new Promise((resolve, reject) => {
    const req = new http.IncomingMessage(null);
    req.method = 'GET';
    req.url = url;
    req.headers = {};
    const res = new http.ServerResponse(req);
    res.end = function end(chunk) {
      const text = chunk === undefined ? '' : Buffer.from(chunk).toString('utf8');
      resolve({
        status: this.statusCode,
        headers: this.getHeaders(),
        json: () => JSON.parse(text),
      });
      return this;
    };
    app.handle(req, res, (err) => reject(err || new Error(`no route answered ${url}`)));
  });
}

async function getHealth() {
  const res = await get('/health');
  assert.equal(res.status, 200);
  return res.json();
}

test('GET /health answers JSON with a whole, non-negative uptimeSeconds', async () => {
  const res = await get('/health');
  assert.equal(res.status, 200);
  assert.match(res.headers['content-type'], /application\/json/);
  const body = res.json();
  assert.equal(typeof body.uptimeSeconds, 'number');
  assert.ok(Number.isInteger(body.uptimeSeconds), `uptimeSeconds ${body.uptimeSeconds} is a whole number`);
  assert.ok(body.uptimeSeconds >= 0, `uptimeSeconds ${body.uptimeSeconds} is not negative`);
});

test('GET /health still reports status ok and holds only status and uptimeSeconds', async () => {
  const body = await getHealth();
  assert.equal(body.status, 'ok');
  assert.deepEqual(Object.keys(body).sort(), ['status', 'uptimeSeconds']);
});

test('GET /health uptimeSeconds counts from process start and grows with time', async () => {
  const first = await getHealth();
  assert.ok(first.uptimeSeconds < 30, `uptimeSeconds ${first.uptimeSeconds} right after start-up is small`);
  // The elapsed time is the input under test here, not a wait for some state.
  await new Promise((resolve) => setTimeout(resolve, 2100));
  const second = await getHealth();
  const grown = second.uptimeSeconds - first.uptimeSeconds;
  assert.ok(grown >= 1 && grown <= 4, `uptimeSeconds grew by ${grown} over 2.1 s (expected 1 to 4)`);
});

test('GET /health uptimeSeconds agrees with GET /api/status of the same process', async () => {
  const health = await getHealth();
  const res = await get('/api/status');
  assert.equal(res.status, 200);
  const status = res.json();
  assert.equal(typeof status.uptimeSeconds, 'number');
  assert.ok(
    Math.abs(health.uptimeSeconds - status.uptimeSeconds) <= 1,
    `health ${health.uptimeSeconds} vs status ${status.uptimeSeconds}`,
  );
});
