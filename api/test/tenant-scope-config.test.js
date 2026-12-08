const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { assertTenantScopeEnabled } = require('../src/config');

describe('contexto de empresa al arrancar', () => {
  it('en producción rechaza apagar el aislamiento', () => {
    assert.throws(
      () => assertTenantScopeEnabled({ NODE_ENV: 'production', TENANT_RLS_REQUEST_SCOPE: '0' }),
      /no arranca/
    );
  });

  it('en producción arranca cuando el aislamiento queda activo', () => {
    assert.doesNotThrow(() => assertTenantScopeEnabled({ NODE_ENV: 'production' }));
    assert.doesNotThrow(() => assertTenantScopeEnabled({
      NODE_ENV: 'production',
      TENANT_RLS_REQUEST_SCOPE: '1',
    }));
  });

  it('en desarrollo permite apagarlo para depurar', () => {
    assert.doesNotThrow(() => assertTenantScopeEnabled({
      NODE_ENV: 'development',
      TENANT_RLS_REQUEST_SCOPE: '0',
    }));
  });
});
