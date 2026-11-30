'use strict';

const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const net = require('node:net');
const express = require('express');

const { version: packageVersion } = require('../package.json');

let app;

// Load src/server.js in this process, keeping the Express app it builds instead of letting it listen.
before(() => {
  delete process.env.APP_LICENCE_KEY;
  const originalListen = express.application.listen;
  express.application.listen = function captureApp() {
    app = this;
    return { close() {} };
  };
  try {
    require('../src/server.js');
  } finally {
    express.application.listen = originalListen;
  }
  assert.ok(app, 'src/server.js builds an Express app');
});

// Sends one request through the app in this process and resolves with its status, headers and body.
function request(method, url) {
  return new Promise((resolve, reject) => {
    const req = new http.IncomingMessage(new net.Socket());
    req.method = method;
    req.url = url;
    req.headers = {};
    const res = new http.ServerResponse(req);
    const chunks = [];
    const write = res.write.bind(res);
    res.write = (chunk, ...rest) => {
      if (chunk) chunks.push(Buffer.from(chunk));
      return write(chunk, ...rest);
    };
    const end = res.end.bind(res);
    res.end = (chunk, ...rest) => {
      if (chunk && typeof chunk !== 'function') chunks.push(Buffer.from(chunk));
      const result = end(chunk, ...rest);
      resolve({
        status: res.statusCode,
        headers: res.getHeaders(),
        body: Buffer.concat(chunks).toString('utf8'),
      });
      return result;
    };
    app.handle(req, res, (err) => reject(err || new Error(`no route answered ${method} ${url}`)));
    req.push(null);
  });
}

test('GET /api/version answers with the package.json version as JSON', async () => {
  const res = await request('GET', '/api/version');
  assert.equal(res.status, 200);
  assert.match(res.headers['content-type'], /application\/json/);
  const body = JSON.parse(res.body);
  assert.equal(typeof packageVersion, 'string');
  assert.notEqual(packageVersion, '');
  assert.deepEqual(body, { version: packageVersion });
});

test('GET /api/version gives the same answer when asked again', async () => {
  const first = await request('GET', '/api/version');
  const firstBody = JSON.parse(first.body);
  const second = await request('GET', '/api/version');
  assert.equal(second.status, 200);
  const secondBody = JSON.parse(second.body);
  assert.deepEqual(firstBody, { version: packageVersion });
  assert.deepEqual(secondBody, firstBody);
});
