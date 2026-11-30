'use strict';

const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const { Duplex } = require('node:stream');
const express = require('express');

let app;

// Loads src/server.js in this process with app.listen stubbed out, so no port is opened.
function loadApp() {
  const originalListen = express.application.listen;
  let captured;
  express.application.listen = function listen() {
    captured = this;
    return { close() {} };
  };
  process.env.APP_LICENCE_KEY = '';
  try {
    require(path.join(__dirname, '..', 'src', 'server.js'));
  } finally {
    express.application.listen = originalListen;
  }
  return captured;
}

// Sends a GET through the Express app over an in-memory socket and returns status, headers and raw body.
function get(url) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const socket = new Duplex({
      read() {},
      write(chunk, encoding, callback) {
        chunks.push(Buffer.from(chunk, encoding));
        callback();
      },
    });
    const req = new http.IncomingMessage(socket);
    req.method = 'GET';
    req.url = url;
    req.headers = {};
    req.push(null);
    const res = new http.ServerResponse(req);
    res.assignSocket(socket);
    res.on('finish', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      const text = raw.slice(raw.indexOf('\r\n\r\n') + 4);
      resolve({ status: res.statusCode, contentType: String(res.getHeader('content-type')), text });
    });
    app.handle(req, res, reject);
  });
}

async function getJson(url) {
  return JSON.parse((await get(url)).text);
}

before(() => {
  app = loadApp();
  assert.ok(app, 'src/server.js builds an Express app');
});

test('GET /health answers JSON with a whole, non-negative uptimeSeconds', async () => {
  const res = await get('/health');
  assert.equal(res.status, 200);
  assert.match(res.contentType, /application\/json/);
  const body = JSON.parse(res.text);
  assert.ok('uptimeSeconds' in body, 'body has uptimeSeconds');
  assert.equal(typeof body.uptimeSeconds, 'number');
  assert.ok(Number.isInteger(body.uptimeSeconds), `uptimeSeconds ${body.uptimeSeconds} is a whole number`);
  assert.ok(body.uptimeSeconds >= 0, `uptimeSeconds ${body.uptimeSeconds} is not negative`);
});

test('GET /health keeps status "ok" and adds only uptimeSeconds', async () => {
  const body = await getJson('/health');
  assert.equal(body.status, 'ok');
  assert.deepEqual(Object.keys(body).sort(), ['status', 'uptimeSeconds']);
});

test('GET /health uptimeSeconds grows with time and agrees with /api/status', async () => {
  const u1 = (await getJson('/health')).uptimeSeconds;
  const t1 = Date.now();
  // The passage of time is what this test checks, so it waits for it.
  await new Promise((resolve) => setTimeout(resolve, 2100));
  const u2 = (await getJson('/health')).uptimeSeconds;
  const elapsedSeconds = (Date.now() - t1) / 1000;
  const s = await getJson('/api/status');
  assert.ok(u2 - u1 >= 1, `uptimeSeconds went from ${u1} to ${u2} after ${elapsedSeconds}s`);
  assert.ok(u2 - u1 <= Math.ceil(elapsedSeconds) + 1, `uptimeSeconds went from ${u1} to ${u2} after ${elapsedSeconds}s`);
  assert.ok(Math.abs(s.uptimeSeconds - u2) <= 1, `/api/status uptime ${s.uptimeSeconds} vs /health uptime ${u2}`);
});

test('GET /health raw body still contains "status":"ok"', async () => {
  const { text } = await get('/health');
  assert.ok(text.includes('"status":"ok"'), `body was ${text}`);
});
