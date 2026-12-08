const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  tenantTransactionAction,
  closeTenantTransaction,
  writeTenantCloseFailure,
} = require('../src/middleware/tenant-rls.middleware');

function fakeClient() {
  const queries = [];
  return {
    queries,
    async query(text) {
      queries.push(text);
      if (text === 'COMMIT' && this.failCommit) {
        throw new Error('transacción abortada');
      }
      return { rows: [] };
    },
  };
}

describe('cierre de la transacción de la petición', () => {
  it('confirma solo cuando la respuesta ya se envió y salió bien', () => {
    assert.equal(tenantTransactionAction({ writableEnded: true, statusCode: 200 }), 'commit');
    assert.equal(tenantTransactionAction({ writableEnded: true, statusCode: 201 }), 'commit');
    assert.equal(tenantTransactionAction({ writableEnded: true, statusCode: 204 }), 'commit');
  });

  it('revierte un error aunque el código de estado viniera en 200 por defecto', () => {
    assert.equal(tenantTransactionAction({ writableEnded: false, statusCode: 200 }), 'rollback');
    assert.equal(tenantTransactionAction({ writableEnded: true, statusCode: 400 }), 'rollback');
    assert.equal(tenantTransactionAction({ writableEnded: true, statusCode: 409 }), 'rollback');
    assert.equal(tenantTransactionAction({ writableEnded: true, statusCode: 500 }), 'rollback');
    assert.equal(tenantTransactionAction(undefined), 'rollback');
  });

  it('envía ROLLBACK cuando el tiquete falla a la mitad', async () => {
    const client = fakeClient();
    await closeTenantTransaction(client, { writableEnded: true, statusCode: 500 });
    assert.deepEqual(client.queries, ['ROLLBACK']);
  });

  it('envía COMMIT cuando la respuesta fue correcta', async () => {
    const client = fakeClient();
    await closeTenantTransaction(client, { writableEnded: true, statusCode: 201 });
    assert.deepEqual(client.queries, ['COMMIT']);
  });

  it('revierte si COMMIT no puede cerrar una transacción ya abortada', async () => {
    const client = fakeClient();
    client.failCommit = true;
    await assert.rejects(
      () => closeTenantTransaction(client, { writableEnded: true, statusCode: 201 }),
      /transacción abortada/
    );
    assert.deepEqual(client.queries, ['COMMIT', 'ROLLBACK']);
  });

  it('responde un mensaje fijo si el cierre de la transacción falla', () => {
    const sent = [];
    const res = {
      headersSent: false,
      statusCode: 200,
      setHeader() {},
    };
    writeTenantCloseFailure(
      res,
      (_chunk) => sent.push(_chunk),
      null,
      null,
      null
    );
    const body = JSON.parse(sent[0]);
    assert.equal(res.statusCode, 500);
    assert.equal(body.message, 'Error interno del servidor.');
    assert.equal(JSON.stringify(body).includes('duplicate key'), false);
    assert.equal(JSON.stringify(body).includes('PostgreSQL'), false);
  });
});
