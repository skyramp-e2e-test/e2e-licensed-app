'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const express = require('express');

// Load src/server.js in this process with the built-in test licence (APP_LICENCE_KEY removed),
// capturing the Express app instead of letting it listen on a port.
function loadApp() {
  delete process.env.APP_LICENCE_KEY;
  const originalListen = express.application.listen;
  let app;
  express.application.listen = function listen() {
    app = this;
    return { close() {} };
  };
  try {
    require(path.join(__dirname, '..', 'src', 'server.js'));
  } finally {
    express.application.listen = originalListen;
  }
  return app;
}

const app = loadApp();

// Sends a GET through the app's own router in-process, with no socket opened.
function get(url) {
  return new Promise((resolve, reject) => {
    const req = new http.IncomingMessage(new net.Socket());
    req.method = 'GET';
    req.url = url;
    req.headers = {};
    const res = new http.ServerResponse(req);
    const chunks = [];
    res.end = function end(chunk) {
      if (chunk) chunks.push(Buffer.from(chunk));
      resolve({
        status: res.statusCode,
        contentType: res.getHeader('content-type'),
        body: JSON.parse(Buffer.concat(chunks).toString('utf8')),
      });
      return this;
    };
    app.handle(req, res, (err) => reject(err || new Error(`no route answered GET ${url}`)));
  });
}

test('GET /health answers 200 JSON with uptimeSeconds as a non-negative whole number', async () => {
  const res = await get('/health');
  assert.equal(res.status, 200);
  assert.match(res.contentType, /^application\/json/);
  const body = res.body;
  assert.ok(Object.hasOwn(body, 'uptimeSeconds'), 'body has uptimeSeconds');
  assert.equal(typeof body.uptimeSeconds, 'number');
  assert.ok(Number.isInteger(body.uptimeSeconds), `uptimeSeconds ${body.uptimeSeconds} is a whole number`);
  assert.ok(body.uptimeSeconds >= 0, `uptimeSeconds ${body.uptimeSeconds} is >= 0`);
});

test('GET /health uptimeSeconds grows as the server keeps running', async (t) => {
  const startUptime = process.uptime();
  const first = (await get('/health')).body.uptimeSeconds;
  assert.ok(first <= 5, `uptimeSeconds right after start-up is small, got ${first}`);
  // The process has now been running 2.2 s longer.
  t.mock.method(process, 'uptime', () => startUptime + 2.2);
  const second = (await get('/health')).body.uptimeSeconds;
  const grown = second - first;
  assert.ok(grown >= 2 && grown <= 4, `uptimeSeconds grew by ${grown} (from ${first} to ${second}) over 2.2s`);
});

test('GET /health uptimeSeconds agrees with GET /api/status for the same process', async () => {
  const health = (await get('/health')).body;
  const status = (await get('/api/status')).body;
  assert.equal(typeof health.uptimeSeconds, 'number');
  assert.equal(typeof status.uptimeSeconds, 'number');
  assert.ok(
    Math.abs(health.uptimeSeconds - status.uptimeSeconds) <= 1,
    `health ${health.uptimeSeconds} vs status ${status.uptimeSeconds}`,
  );
});

test('GET /health still reports status ok and adds only uptimeSeconds', async () => {
  const body = (await get('/health')).body;
  assert.equal(body.status, 'ok');
  assert.deepEqual(Object.keys(body).sort(), ['status', 'uptimeSeconds']);
});
