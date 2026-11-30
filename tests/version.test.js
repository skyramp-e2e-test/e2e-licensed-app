'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const net = require('node:net');
const express = require('express');

const { version: packageVersion } = require('../package.json');

const serverPath = require.resolve('../src/server.js');

// Loads src/server.js in this process with the given env overrides and returns its Express app,
// without letting it listen on a port.
function loadApp(envOverrides = {}) {
  const savedEnv = { ...process.env };
  const originalListen = express.application.listen;
  let app;
  express.application.listen = function listen() {
    app = this;
  };
  Object.assign(process.env, envOverrides);
  delete require.cache[serverPath];
  try {
    require(serverPath);
  } finally {
    express.application.listen = originalListen;
    process.env = savedEnv;
  }
  assert.ok(app, 'src/server.js registers an app');
  return app;
}

// Sends a GET through the app's own handler and resolves with the response it ends with.
function get(app, url) {
  return new Promise((resolve, reject) => {
    const req = new http.IncomingMessage(new net.Socket());
    req.method = 'GET';
    req.url = url;
    req.headers = {};
    const res = new http.ServerResponse(req);
    res.end = (chunk) => {
      resolve({
        status: res.statusCode,
        contentType: res.getHeader('content-type'),
        body: chunk === undefined ? '' : chunk.toString(),
      });
      return res;
    };
    app.handle(req, res, (err) => reject(err || new Error(`no route answered GET ${url}`)));
  });
}

test('GET /api/version answers with the version from package.json', async () => {
  const app = loadApp();
  const res = await get(app, '/api/version');
  assert.equal(res.status, 200);
  assert.match(res.contentType, /application\/json/);
  const body = JSON.parse(res.body);
  assert.equal(typeof body.version, 'string');
  assert.notEqual(body.version, '');
  assert.deepEqual(body, { version: packageVersion });
});

test('GET /api/version answers on the built-in test licence', async () => {
  const app = loadApp({ APP_LICENCE_KEY: '' });
  const res = await get(app, '/api/version');
  assert.equal(res.status, 200);
  assert.deepEqual(JSON.parse(res.body), { version: packageVersion });
});
