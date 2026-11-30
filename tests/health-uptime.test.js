'use strict';

const { test, before, mock } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const net = require('node:net');
const express = require('express');

let app;

// Load src/server.js in this process, keeping the app it builds instead of letting it listen on a port.
before(() => {
  process.env.APP_LICENCE_KEY = '';
  mock.method(express.application, 'listen', function listen() {
    app = this;
    return { close() {} };
  });
  mock.method(console, 'log', () => {});
  require('../src/server.js');
  assert.ok(app, 'src/server.js builds an Express app');
});

// Sends one GET through the app in-process and resolves with its status, headers and JSON body.
function get(url) {
  return new Promise((resolve, reject) => {
    const req = new http.IncomingMessage(new net.Socket());
    req.method = 'GET';
    req.url = url;
    req.headers = {};
    const res = new http.ServerResponse(req);
    res.end = (chunk) => {
      try {
        resolve({
          status: res.statusCode,
          contentType: res.getHeader('content-type'),
          body: JSON.parse(String(chunk)),
        });
      } catch (err) {
        reject(err);
      }
      return res;
    };
    app(req, res, reject);
  });
}

test('GET /health answers 200 JSON with a whole, non-negative uptimeSeconds', async () => {
  const res = await get('/health');
  assert.equal(res.status, 200);
  assert.match(res.contentType, /application\/json/);
  const body = res.body;
  assert.equal(typeof body.uptimeSeconds, 'number');
  assert.ok(Number.isInteger(body.uptimeSeconds), `uptimeSeconds ${body.uptimeSeconds} is a whole number`);
  assert.ok(body.uptimeSeconds >= 0, `uptimeSeconds ${body.uptimeSeconds} is not negative`);
});

test('GET /health keeps status "ok" and adds only uptimeSeconds', async () => {
  const { body } = await get('/health');
  assert.equal(body.status, 'ok');
  assert.deepEqual(Object.keys(body).sort(), ['status', 'uptimeSeconds']);
});

test('GET /health uptimeSeconds grows in seconds and agrees with /api/status', async (t) => {
  // Move the process clock (process.uptime and Date) forward 2600ms instead of waiting for it.
  const realUptime = process.uptime.bind(process);
  let advancedMs = 0;
  t.mock.method(process, 'uptime', () => realUptime() + advancedMs / 1000);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });

  const u1 = (await get('/health')).body.uptimeSeconds;
  advancedMs += 2600;
  t.mock.timers.tick(2600);
  const u2 = (await get('/health')).body.uptimeSeconds;
  const s = (await get('/api/status')).body;

  const grew = u2 - u1;
  assert.ok(grew >= 2 && grew <= 4, `uptimeSeconds grew by ${grew} over ~2.6s, expected 2..4`);
  assert.ok(Math.abs(s.uptimeSeconds - u2) <= 1, `/api/status uptimeSeconds ${s.uptimeSeconds} vs /health ${u2}`);
  const sinceStart = (Date.now() - Date.parse(s.startedAt)) / 1000;
  assert.ok(Math.abs(sinceStart - u2) <= 2, `time since startedAt ${sinceStart}s vs /health ${u2}`);
});
