'use strict';

const { test, before, mock } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const express = require('express');

let app;

// Load src/server.js in this process, keeping the Express app it builds instead of letting it listen on a port.
before(() => {
  process.env.APP_LICENCE_KEY = '';
  mock.method(express.application, 'listen', function captureApp() {
    app = this;
    return this;
  });
  require(path.join(__dirname, '..', 'src', 'server.js'));
  mock.restoreAll();
  assert.ok(app, 'src/server.js built an Express app');
});

// Hand a GET request to the app directly and resolve with the response it writes.
function get(route) {
  return new Promise((resolve, reject) => {
    const req = new http.IncomingMessage(new net.Socket());
    req.method = 'GET';
    req.url = route;
    req.headers = {};
    const res = new http.ServerResponse(req);
    res.end = (chunk) => {
      resolve({
        status: res.statusCode,
        contentType: res.getHeader('content-type'),
        body: JSON.parse(Buffer.isBuffer(chunk) ? chunk.toString('utf8') : chunk),
      });
      return res;
    };
    app(req, res, reject);
  });
}

test('GET /health answers 200 JSON with a non-negative integer uptimeSeconds', async () => {
  const { status, contentType, body } = await get('/health');
  assert.equal(status, 200);
  assert.match(contentType, /application\/json/);
  assert.equal(typeof body.uptimeSeconds, 'number');
  assert.ok(Number.isInteger(body.uptimeSeconds), `uptimeSeconds ${body.uptimeSeconds} is an integer`);
  assert.ok(body.uptimeSeconds >= 0, `uptimeSeconds ${body.uptimeSeconds} is >= 0`);
});

test('GET /health keeps status "ok" and adds only uptimeSeconds', async () => {
  const { body } = await get('/health');
  assert.equal(body.status, 'ok');
  assert.deepEqual(body, { status: 'ok', uptimeSeconds: body.uptimeSeconds });
});

test('GET /health uptimeSeconds grows as the server keeps running', async (t) => {
  // The process clock is driven by the test: 2.5 s pass between the two reads.
  let clock = 10.2;
  t.mock.method(process, 'uptime', () => clock);
  const first = (await get('/health')).body.uptimeSeconds;
  clock += 2.5;
  const second = (await get('/health')).body.uptimeSeconds;
  const grew = second - first;
  assert.ok(grew >= 2 && grew <= 4, `uptimeSeconds went from ${first} to ${second}; expected it to grow by 2 to 4`);
});

test('GET /health uptimeSeconds agrees with GET /api/status uptimeSeconds', async (t) => {
  // About 2 s into the process, read back to back.
  let clock = 2.4;
  t.mock.method(process, 'uptime', () => clock);
  const health = (await get('/health')).body;
  clock += 0.01;
  const status = (await get('/api/status')).body;
  assert.equal(typeof status.uptimeSeconds, 'number');
  assert.ok(
    Math.abs(health.uptimeSeconds - status.uptimeSeconds) <= 1,
    `/health uptimeSeconds ${health.uptimeSeconds} vs /api/status uptimeSeconds ${status.uptimeSeconds}`,
  );
});
