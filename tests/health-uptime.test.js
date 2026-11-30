'use strict';

const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const serverPath = path.join(__dirname, '..', 'src', 'server.js');

// Load src/server.js in this process with Express's app.listen turned into a no-op, and keep the
// app it builds, so requests are handled by the real Express app without opening a port.
function loadApp() {
  const expressPath = require.resolve('express', { paths: [path.dirname(serverPath)] });
  const realExpress = require(expressPath);
  let app;
  const wrapped = Object.assign(function express(...args) {
    app = realExpress(...args);
    app.listen = () => {};
    return app;
  }, realExpress);
  const cached = require.cache[expressPath];
  const original = cached.exports;
  cached.exports = wrapped;
  try {
    delete require.cache[serverPath];
    require(serverPath);
  } finally {
    cached.exports = original;
  }
  return app;
}

// Send GET <url> through the app and resolve with the status, headers and parsed JSON body.
function get(app, url) {
  return new Promise((resolve, reject) => {
    const headers = {};
    const req = { method: 'GET', url, headers: {}, connection: {}, socket: {} };
    const res = {
      statusCode: 200,
      headersSent: false,
      setHeader(name, value) { headers[name.toLowerCase()] = value; },
      getHeader(name) { return headers[name.toLowerCase()]; },
      removeHeader(name) { delete headers[name.toLowerCase()]; },
      end(chunk) {
        this.headersSent = true;
        try {
          const text = chunk === undefined ? '' : chunk.toString();
          resolve({ status: this.statusCode, headers, body: JSON.parse(text) });
        } catch (err) {
          reject(err);
        }
      },
    };
    app(req, res, (err) => reject(err || new Error(`no route answered GET ${url}`)));
  });
}

let app;

before(() => {
  app = loadApp();
});

test('GET /health answers 200 JSON with an uptimeSeconds field', async () => {
  const res = await get(app, '/health');
  assert.equal(res.status, 200);
  assert.match(res.headers['content-type'], /application\/json/);
  assert.ok(Object.hasOwn(res.body, 'uptimeSeconds'), `body has uptimeSeconds: ${JSON.stringify(res.body)}`);
});

test('GET /health uptimeSeconds is a whole non-negative number of seconds for this process', async () => {
  const { body } = await get(app, '/health');
  assert.equal(typeof body.uptimeSeconds, 'number');
  assert.ok(Number.isInteger(body.uptimeSeconds), `${body.uptimeSeconds} is a whole number`);
  assert.ok(body.uptimeSeconds >= 0, `${body.uptimeSeconds} is not negative`);
  assert.ok(body.uptimeSeconds < 60, `${body.uptimeSeconds} is the uptime of a process started moments ago`);
});

test('GET /health uptimeSeconds grows as the process keeps running', async (t) => {
  // The process clock is advanced by 2.2 s between the two requests instead of waiting for it.
  let uptime = 5;
  t.mock.method(process, 'uptime', () => uptime);
  const first = await get(app, '/health');
  uptime += 2.2;
  const second = await get(app, '/health');
  assert.ok(
    second.body.uptimeSeconds >= first.body.uptimeSeconds + 1,
    `uptimeSeconds went from ${first.body.uptimeSeconds} to ${second.body.uptimeSeconds} over 2.2 s`,
  );
});

test('GET /health still reports status ok', async () => {
  const { status, body } = await get(app, '/health');
  assert.equal(status, 200);
  assert.equal(body.status, 'ok');
});

test('GET /health uptimeSeconds agrees with GET /api/status', async () => {
  const status = await get(app, '/api/status');
  const health = await get(app, '/health');
  assert.equal(status.status, 200);
  assert.equal(health.status, 200);
  assert.equal(typeof status.body.uptimeSeconds, 'number');
  assert.ok(
    Math.abs(health.body.uptimeSeconds - status.body.uptimeSeconds) <= 1,
    `/health ${health.body.uptimeSeconds} vs /api/status ${status.body.uptimeSeconds}`,
  );
});
