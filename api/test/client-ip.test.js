const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const express = require('express');
const { clientIp } = require('../src/middleware/auth.middleware');

function listen(app) {
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => resolve(server));
  });
}

function get(server, headers) {
  const { port } = server.address();
  return new Promise((resolve, reject) => {
    const req = http.request(
      { hostname: '127.0.0.1', port, path: '/ip', method: 'GET', headers },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        });
      }
    );
    req.on('error', reject);
    req.end();
  });
}

describe('dirección usada en el límite de ingreso', () => {
  it('ignora X-Forwarded-For cuando el proxy no es de confianza', async () => {
    const app = express();
    app.get('/ip', (req, res) => {
      res.json({ ip: clientIp(req) });
    });
    const server = await listen(app);
    try {
      const body = await get(server, { 'x-forwarded-for': '9.9.9.9' });
      assert.notEqual(body.ip, '9.9.9.9');
      assert.match(body.ip, /^(127\.0\.0\.1|::1|::ffff:127\.0\.0\.1)$/);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('usa la dirección que dejó el proxy de confianza, no la primera inventada', async () => {
    const app = express();
    app.set('trust proxy', 1);
    app.get('/ip', (req, res) => {
      res.json({ ip: clientIp(req) });
    });
    const server = await listen(app);
    try {
      const body = await get(server, { 'x-forwarded-for': '1.2.3.4, 5.6.7.8' });
      assert.equal(body.ip, '5.6.7.8');
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
