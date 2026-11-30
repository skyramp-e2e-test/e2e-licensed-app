'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { Socket } = require('node:net');
const Module = require('node:module');
const path = require('node:path');

const pkg = require(path.join(__dirname, '..', 'package.json'));

// Load src/server.js in this process with the real Express, but keep it from opening a port:
// the app it builds is captured and its listen() does nothing.
function loadApp() {
  const express = require('express');
  let app;
  const fakeExpress = Object.assign((...args) => {
    app = express(...args);
    app.listen = () => {};
    return app;
  }, express);
  const originalLoad = Module._load;
  const savedKey = process.env.APP_LICENCE_KEY;
  process.env.APP_LICENCE_KEY = '';
  Module._load = function load(request, ...rest) {
    return request === 'express' ? fakeExpress : originalLoad.call(this, request, ...rest);
  };
  try {
    const serverPath = require.resolve(path.join(__dirname, '..', 'src', 'server.js'));
    delete require.cache[serverPath];
    require(serverPath);
  } finally {
    Module._load = originalLoad;
    if (savedKey === undefined) delete process.env.APP_LICENCE_KEY;
    else process.env.APP_LICENCE_KEY = savedKey;
  }
  return app;
}

// Dispatch one request through the Express app without a network: a request and response
// on an unconnected socket, with the response body collected from end().
function request(app, method, url) {
  return new Promise((resolve, reject) => {
    const req = new http.IncomingMessage(new Socket());
    req.method = method;
    req.url = url;
    req.headers = {};
    req.push(null);
    const res = new http.ServerResponse(req);
    const chunks = [];
    res.write = (chunk) => {
      chunks.push(Buffer.from(chunk));
      return true;
    };
    res.end = (chunk) => {
      if (chunk) chunks.push(Buffer.from(chunk));
      resolve({
        status: res.statusCode,
        headers: res.getHeaders(),
        body: Buffer.concat(chunks).toString('utf8'),
      });
    };
    app.handle(req, res, (err) => reject(err || new Error(`no route answered ${method} ${url}`)));
  });
}

test('GET /api/version reports the version from package.json', async () => {
  const app = loadApp();
  assert.ok(app, 'src/server.js builds an Express app');
  const res = await request(app, 'GET', '/api/version');
  assert.equal(res.status, 200);
  assert.match(res.headers['content-type'], /application\/json/);
  const body = JSON.parse(res.body);
  assert.equal(typeof body.version, 'string');
  assert.equal(body.version, pkg.version);
});
