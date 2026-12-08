const { after, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { basePool } = require('../src/db');
const {
  requireRoles,
  requireSuperadmin,
  requireWritePermission,
} = require('../src/middleware/roles.middleware');

after(() => basePool.end());

function run(middleware, user) {
  const req = { user };
  const res = {
    statusCode: null,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
  let passed = false;
  middleware(req, res, () => {
    passed = true;
  });
  return { passed, statusCode: res.statusCode, body: res.body };
}

describe('permisos', () => {
  const tenantRoute = requireRoles(['admin', 'superadmin']);

  it('deja pasar al administrador de la organización', () => {
    const result = run(tenantRoute, { role: 'admin', clientId: 'org' });
    assert.equal(result.passed, true);
  });

  it('rechaza un rol que no es administrador', () => {
    for (const role of ['operario', 'contador', '']) {
      const result = run(tenantRoute, { role });
      assert.equal(result.passed, false);
      assert.equal(result.statusCode, 403);
    }
  });

  it('pide una organización al superadministrador antes de entrar a la empresa', () => {
    const result = run(tenantRoute, { role: 'superadmin' });
    assert.equal(result.passed, false);
    assert.equal(result.statusCode, 400);
    assert.equal(result.body.code, 'TENANT_REQUIRED');
  });

  it('deja pasar al superadministrador cuando ya eligió la organización', () => {
    const result = run(tenantRoute, { role: 'superadmin', actingClientId: 'org', clientId: 'org' });
    assert.equal(result.passed, true);
  });

  it('no deja al superadministrador en una ruta que no lo incluye', () => {
    const result = run(requireRoles(['admin']), {
      role: 'superadmin',
      actingClientId: 'org',
      clientId: 'org',
    });
    assert.equal(result.statusCode, 403);
    assert.equal(result.body.code, 'SUPERADMIN_ROUTE_DENIED');
  });

  it('reserva la plataforma al superadministrador', () => {
    assert.equal(run(requireSuperadmin, { role: 'superadmin' }).passed, true);
    assert.equal(run(requireSuperadmin, { role: 'admin' }).statusCode, 403);
  });

  it('permite escribir solo a administrador y superadministrador', () => {
    for (const role of ['admin', 'administrador', 'superadmin']) {
      assert.equal(run(requireWritePermission, { role }).passed, true);
    }
    for (const role of ['operario', 'consulta', '']) {
      const result = run(requireWritePermission, { role });
      assert.equal(result.passed, false);
      assert.equal(result.statusCode, 403);
    }
  });
});
