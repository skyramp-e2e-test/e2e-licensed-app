'use strict';

const { test, mock } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const net = require('node:net');
const express = require('express');

// Load src/server.js in this process with the built-in test licence, keeping the Express app it
// builds instead of letting it open a port.
let app;
mock.method(express.application, 'listen', function listen() {
  app = this;
  return this;
});
delete process.env.APP_LICENCE_KEY;
require('../src/server.js');

// Sends a GET request through the app in memory and resolves with its status, headers and JSON body.
function get(url) {
  return new Promise((resolve, reject) => {
    const req = new http.IncomingMessage(new net.Socket());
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

test('GET /health reports uptimeSeconds as a non-negative whole number of seconds', async () => {
  const res = await get('/health');
  assert.equal(res.status, 200);
  assert.match(res.contentType, /application\/json/);
  const body = res.body;
  assert.equal(typeof body.uptimeSeconds, 'number');
  assert.ok(Number.isInteger(body.uptimeSeconds), `uptimeSeconds ${body.uptimeSeconds} is a whole number`);
  assert.ok(body.uptimeSeconds >= 0, `uptimeSeconds ${body.uptimeSeconds} is not negative`);
});

test('GET /health keeps status "ok" and adds only uptimeSeconds', async () => {
  const res = await get('/health');
  assert.equal(res.status, 200);
  const body = res.body;
  assert.equal(body.status, 'ok');
  assert.deepEqual(Object.keys(body).sort(), ['status', 'uptimeSeconds']);
});

test('GET /health uptimeSeconds grows with time and matches GET /api/status', async (t) => {
  // Drive the process clock instead of sleeping: the first reads happen at 10.2 s of uptime,
  // the second /health read 2.6 s later.
  let uptime = 10.2;
  t.mock.method(process, 'uptime', () => uptime);

  const u1 = (await get('/health')).body.uptimeSeconds;
  const s1 = (await get('/api/status')).body.uptimeSeconds;
  assert.ok(Math.abs(s1 - u1) <= 1, `/api/status uptimeSeconds ${s1} is within 1 of /health uptimeSeconds ${u1}`);

  uptime += 2.6;
  const u2 = (await get('/health')).body.uptimeSeconds;
  assert.ok(u2 - u1 >= 2, `uptimeSeconds grew from ${u1} to ${u2}, by at least 2`);
  assert.ok(u2 - u1 <= 5, `uptimeSeconds grew from ${u1} to ${u2}, by at most 5`);
});
