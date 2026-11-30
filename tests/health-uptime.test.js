'use strict';

const { test, mock, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const express = require('express');

let app;

// Load src/server.js in this process: capture its Express app instead of letting it listen on a port.
before(() => {
  process.env.APP_LICENCE_KEY = '';
  mock.method(express.application, 'listen', function captureApp() {
    app = this;
    return { close() {} };
  });
  mock.method(console, 'log', () => {});
  require(path.join(__dirname, '..', 'src', 'server.js'));
});

after(() => mock.restoreAll());

// Send a GET through the Express app in this process and resolve with its status, headers and JSON body.
function get(route) {
  return new Promise((resolve, reject) => {
    const req = new http.IncomingMessage(new net.Socket());
    req.method = 'GET';
    req.url = route;
    req.headers = {};
    const res = new http.ServerResponse(req);
    const chunks = [];
    res.write = (chunk) => {
      chunks.push(Buffer.from(chunk));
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
      return res;
    };
    app(req, res, reject);
  });
}

test('GET /health answers 200 JSON with uptimeSeconds as a non-negative whole number', async () => {
  const { status, contentType, body } = await get('/health');
  assert.equal(status, 200);
  assert.match(String(contentType), /application\/json/);
  assert.ok('uptimeSeconds' in body, 'body has an uptimeSeconds field');
  assert.equal(typeof body.uptimeSeconds, 'number');
  assert.ok(Number.isInteger(body.uptimeSeconds), `uptimeSeconds ${body.uptimeSeconds} is a whole number`);
  assert.ok(body.uptimeSeconds >= 0, `uptimeSeconds ${body.uptimeSeconds} is not negative`);
});

test('GET /health keeps its status field as "ok"', async () => {
  const { body } = await get('/health');
  assert.equal(body.status, 'ok');
});

test('GET /health uptimeSeconds grows as the process keeps running', async (t) => {
  // The process clock advances by 2.6 s between the two requests.
  const clock = [10.2, 12.8];
  t.mock.method(process, 'uptime', () => clock[0]);
  const first = (await get('/health')).body.uptimeSeconds;
  clock.shift();
  const second = (await get('/health')).body.uptimeSeconds;
  assert.ok(second >= first, `second ${second} is not below first ${first}`);
  assert.ok(second >= first + 2, `second ${second} is at least first ${first} + 2`);
});

test('GET /health uptimeSeconds agrees with GET /api/status uptimeSeconds', async (t) => {
  // The process has been running about 1.5 s, so both values are past the first second.
  t.mock.method(process, 'uptime', () => 1.6);
  const status = (await get('/api/status')).body;
  const health = (await get('/health')).body;
  assert.equal(typeof health.uptimeSeconds, 'number');
  assert.ok(status.uptimeSeconds >= 1, `GET /api/status uptimeSeconds ${status.uptimeSeconds} is past the first second`);
  assert.ok(
    Math.abs(status.uptimeSeconds - health.uptimeSeconds) <= 1,
    `GET /api/status ${status.uptimeSeconds} and GET /health ${health.uptimeSeconds} differ by at most 1`,
  );
});
