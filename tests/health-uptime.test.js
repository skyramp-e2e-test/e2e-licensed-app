'use strict';

const { describe, test, before, after, mock } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const net = require('node:net');
const { setTimeout: delay } = require('node:timers/promises');
const express = require('express');

// Sends one request through the app in this process: no socket is opened and nothing listens.
function request(app, method, url) {
  return new Promise((resolve, reject) => {
    const req = new http.IncomingMessage(new net.Socket());
    req.method = method;
    req.url = url;
    req.headers = {};
    const res = new http.ServerResponse(req);
    const chunks = [];
    res.write = (chunk) => {
      if (chunk) chunks.push(Buffer.from(chunk));
      return true;
    };
    res.end = (chunk) => {
      if (chunk && typeof chunk !== 'function') chunks.push(Buffer.from(chunk));
      const text = Buffer.concat(chunks).toString('utf8');
      resolve({
        status: res.statusCode,
        contentType: res.getHeader('content-type'),
        json: () => JSON.parse(text),
      });
      return res;
    };
    app.handle(req, res, (err) => reject(err || new Error(`no route answered ${method} ${url}`)));
  });
}

describe('GET /health uptime', () => {
  let app;
  let startedAtMs;
  const savedKey = process.env.APP_LICENCE_KEY;

  before(() => {
    // An empty key selects the built-in test licence, so the app loads whatever key the environment holds.
    process.env.APP_LICENCE_KEY = '';
    // Capture the app src/server.js builds instead of letting it listen on a port.
    mock.method(express.application, 'listen', function listen() {
      app = this;
      return { close() {} };
    });
    mock.method(console, 'log', () => {});
    startedAtMs = Date.now();
    require('../src/server.js');
    assert.ok(app, 'src/server.js built an Express app');
  });

  after(() => {
    mock.restoreAll();
    if (savedKey === undefined) delete process.env.APP_LICENCE_KEY;
    else process.env.APP_LICENCE_KEY = savedKey;
  });

  test('answers 200 JSON with uptimeSeconds as a non-negative whole number', async () => {
    const res = await request(app, 'GET', '/health');
    assert.equal(res.status, 200);
    assert.match(res.contentType, /application\/json/);
    const body = res.json();
    assert.equal(typeof body.uptimeSeconds, 'number');
    assert.ok(Number.isInteger(body.uptimeSeconds), `uptimeSeconds ${body.uptimeSeconds} is a whole number`);
    assert.ok(body.uptimeSeconds >= 0, `uptimeSeconds ${body.uptimeSeconds} is not negative`);
  });

  test('keeps status "ok" and adds only uptimeSeconds', async () => {
    const body = (await request(app, 'GET', '/health')).json();
    assert.equal(body.status, 'ok');
    assert.deepEqual(Object.keys(body).sort(), ['status', 'uptimeSeconds']);
  });

  test('uptimeSeconds tracks process uptime and agrees with /api/status', async () => {
    const firstAt = Date.now();
    const u1 = (await request(app, 'GET', '/health')).json().uptimeSeconds;

    // Poll until /health reports at least 2 s more, for up to 4 s: a constant or frozen value never gets there.
    let u2 = u1;
    let status;
    while (u2 < u1 + 2 && Date.now() - firstAt < 4000) {
      await delay(100);
      status = (await request(app, 'GET', '/api/status')).json();
      u2 = (await request(app, 'GET', '/health')).json().uptimeSeconds;
    }
    const now = Date.now();

    assert.ok(u2 >= u1 + 2, `uptimeSeconds grew from ${u1} to ${u2} within ${(now - firstAt) / 1000} s`);
    const sinceStart = (now - startedAtMs) / 1000;
    assert.ok(Math.abs(u2 - sinceStart) <= 1.5, `uptimeSeconds ${u2} vs ${sinceStart} s since start-up`);
    assert.ok(Math.abs(status.uptimeSeconds - u2) <= 1, `/api/status ${status.uptimeSeconds} vs /health ${u2}`);
    const sinceStartedAt = (now - Date.parse(status.startedAt)) / 1000;
    assert.ok(Math.abs(sinceStartedAt - u2) <= 1.5, `uptimeSeconds ${u2} vs ${sinceStartedAt} s since startedAt`);
  });
});
