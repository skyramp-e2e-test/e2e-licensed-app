'use strict';

const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const express = require('express');

let app;

before(() => {
  // Load src/server.js in this process: capture its Express app instead of letting it listen on a port.
  const originalListen = express.application.listen;
  express.application.listen = function captureApp() {
    app = this;
    return undefined;
  };
  // An empty key selects the built-in test licence, so a key in the environment cannot stop start-up.
  process.env.APP_LICENCE_KEY = '';
  try {
    require(path.join(__dirname, '..', 'src', 'server.js'));
  } finally {
    express.application.listen = originalListen;
  }
  assert.ok(app, 'src/server.js created its Express app');
});

// Sends a GET through the app's request handler in this process, with no socket opened.
function getJson(route) {
  return new Promise((resolve, reject) => {
    const req = new http.IncomingMessage(new net.Socket());
    req.method = 'GET';
    req.url = route;
    req.headers = {};
    const res = new http.ServerResponse(req);
    const chunks = [];
    res.write = (chunk) => {
      if (chunk) chunks.push(Buffer.from(chunk));
      return true;
    };
    res.end = (chunk) => {
      if (chunk) chunks.push(Buffer.from(chunk));
      try {
        resolve({
          status: res.statusCode,
          contentType: res.getHeader('content-type'),
          body: JSON.parse(Buffer.concat(chunks).toString('utf8')),
        });
      } catch (err) {
        reject(err);
      }
    };
    app(req, res, reject);
  });
}

test('GET /health answers 200 JSON with a whole, non-negative uptimeSeconds', async () => {
  const { status, contentType, body } = await getJson('/health');
  assert.equal(status, 200);
  assert.match(contentType, /^application\/json/);
  assert.equal(typeof body.uptimeSeconds, 'number');
  assert.ok(Number.isInteger(body.uptimeSeconds), `uptimeSeconds ${body.uptimeSeconds} is a whole number`);
  assert.ok(body.uptimeSeconds >= 0, `uptimeSeconds ${body.uptimeSeconds} is not negative`);
});

test('GET /health uptimeSeconds grows while the server keeps running', async () => {
  const first = (await getJson('/health')).body.uptimeSeconds;
  assert.ok(first <= 10, `a just-started server reports a small uptime, got ${first}`);
  // The elapsed time is what this test measures, so it waits for that time to pass.
  await new Promise((resolve) => setTimeout(resolve, 2100));
  const second = (await getJson('/health')).body.uptimeSeconds;
  assert.ok(second > first, `second reading ${second} is greater than the first ${first}`);
  const diff = second - first;
  assert.ok(diff >= 1 && diff <= 4, `uptime grew by ${diff} seconds over about 2.1 seconds`);
});

test('GET /health keeps status ok and adds only uptimeSeconds', async () => {
  const { body } = await getJson('/health');
  assert.equal(body.status, 'ok');
  assert.deepEqual(Object.keys(body).sort(), ['status', 'uptimeSeconds']);
});

test('GET /health uptimeSeconds agrees with GET /api/status', async () => {
  const status = (await getJson('/api/status')).body;
  const health = (await getJson('/health')).body;
  assert.equal(typeof status.uptimeSeconds, 'number');
  assert.ok(
    Math.abs(health.uptimeSeconds - status.uptimeSeconds) <= 1,
    `/health ${health.uptimeSeconds} vs /api/status ${status.uptimeSeconds}`,
  );
});
