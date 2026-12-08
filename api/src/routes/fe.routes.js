const express = require('express');
const { requireAuth } = require('../middleware/auth.middleware');
const { requireCsrf } = require('../middleware/csrf.middleware');
const {
  requireRoles,
  requireEffectiveClient,
  requireWritePermission,
} = require('../middleware/roles.middleware');
const settings = require('../services/fe-settings.service');
const sales = require('../services/fe-sales.service');
const purchases = require('../services/fe-purchases.service');
const pipeline = require('../services/fe-pipeline.service');
const { getAccessToken } = require('../fe/mh');
const catalogs = require('../fe/catalogs');

const router = express.Router();

router.use(requireAuth, requireRoles(['superadmin']), requireEffectiveClient);

function sendError(res, error, fallback) {
  if (error.status) return res.status(error.status).json({ message: error.message });
  if (error.code === '23505') return res.status(409).json({ message: 'Esa emisión ya está registrada.' });
  console.error(fallback, error);
  return res.status(500).json({ message: fallback });
}

router.get('/catalogs', (_req, res) => {
  res.json({
    environment: 'stag',
    sale_conditions: catalogs.SALE_CONDITIONS,
    payment_methods: catalogs.PAYMENT_METHODS,
    reference_codes: catalogs.listPairs(catalogs.REFERENCE_CODES),
    reference_document_types: catalogs.listPairs(catalogs.REFERENCE_DOCUMENT_TYPES),
    id_types: catalogs.ID_TYPES,
    tax_conditions: catalogs.TAX_CONDITIONS,
    document_labels: catalogs.DOCUMENT_LABELS,
  });
});

function canEditSystemProvider(req) {
  return String(req.user?.role || '').trim().toLowerCase() === 'superadmin';
}

router.get('/settings', async (req, res) => {
  try {
    return res.json(await settings.getSettings(req.user.clientId, {
      includeProvider: canEditSystemProvider(req),
    }));
  } catch (error) {
    return sendError(res, error, 'No se pudo leer la configuración de Hacienda.');
  }
});

router.put('/settings', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    const canEditProvider = canEditSystemProvider(req);
    return res.json(await settings.saveSettings(req.user.clientId, req.body || {}, {
      canEditProvider,
    }));
  } catch (error) {
    return sendError(res, error, 'No se pudo guardar la configuración de Hacienda.');
  }
});

router.post('/settings/test-token', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    const { withTenantTransaction } = require('../db/tenantTxn');
    const ready = await withTenantTransaction(req.user.clientId, (db) => settings.loadReady(db, req.user.clientId));
    await getAccessToken({
      username: ready.atv_username,
      password: ready.atvPassword,
      forceRefresh: true,
    });
    return res.json({ ok: true, environment: 'stag' });
  } catch (error) {
    return sendError(res, error, 'No se pudo obtener el token de ATV.');
  }
});

router.get('/sales/:saleId', async (req, res) => {
  try {
    return res.json(await sales.getSaleFe(req.user.clientId, req.params.saleId));
  } catch (error) {
    return sendError(res, error, 'No se pudo preparar el comprobante de la venta.');
  }
});

router.post('/sales/:saleId', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    return res.status(201).json(await sales.emitSale(req.user.clientId, req.user.id, req.params.saleId, req.body || {}));
  } catch (error) {
    return sendError(res, error, 'No se pudo emitir el comprobante de la venta.');
  }
});

router.post('/documents/:id/credit', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    return res.status(201).json(await sales.emitAdjustment(req.user.clientId, req.user.id, req.params.id, req.body || {}, '03'));
  } catch (error) {
    return sendError(res, error, 'No se pudo emitir la nota de crédito.');
  }
});

router.post('/documents/:id/debit', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    return res.status(201).json(await sales.emitAdjustment(req.user.clientId, req.user.id, req.params.id, req.body || {}, '02'));
  } catch (error) {
    return sendError(res, error, 'No se pudo emitir la nota de débito.');
  }
});

router.post('/documents/:id/consult', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    return res.json(await pipeline.consultDocument(req.user.clientId, req.params.id));
  } catch (error) {
    return sendError(res, error, 'No se pudo consultar el comprobante.');
  }
});

router.post('/documents/:id/retry', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    const { withTenantTransaction } = require('../db/tenantTxn');
    await withTenantTransaction(req.user.clientId, (db) => pipeline.patchDocument(db, req.user.clientId, req.params.id, {
      gave_up: false,
      next_attempt_at: new Date(),
    }));
    return res.json(await pipeline.processDocument(req.user.clientId, req.params.id));
  } catch (error) {
    return sendError(res, error, 'No se pudo reintentar el comprobante.');
  }
});

router.get('/documents/:id/xml', async (req, res) => {
  try {
    const file = await pipeline.documentFile(req.user.clientId, req.params.id, 'xml');
    res.set('Content-Type', file.type);
    res.set('Content-Disposition', `attachment; filename="${file.filename}"`);
    return res.send(file.body);
  } catch (error) {
    return sendError(res, error, 'No se pudo descargar el XML.');
  }
});

router.get('/documents/:id/pdf', async (req, res) => {
  try {
    const file = await pipeline.documentFile(req.user.clientId, req.params.id, 'pdf');
    res.set('Content-Type', file.type);
    res.set('Content-Disposition', `attachment; filename="${file.filename}"`);
    return res.send(file.body);
  } catch (error) {
    return sendError(res, error, 'No se pudo descargar el PDF.');
  }
});

router.get('/purchases/selections', async (req, res) => {
  try {
    return res.json(await purchases.listSelectionPurchases(req.user.clientId));
  } catch (error) {
    return sendError(res, error, 'No se pudieron cargar las selecciones.');
  }
});

router.get('/purchases', async (req, res) => {
  try {
    return res.json(await purchases.listPurchases(req.user.clientId));
  } catch (error) {
    return sendError(res, error, 'No se pudieron cargar las compras.');
  }
});

router.post('/purchases/fec', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    return res.status(201).json(await purchases.emitFec(req.user.clientId, req.user.id, req.body || {}));
  } catch (error) {
    return sendError(res, error, 'No se pudo emitir la factura de compra.');
  }
});

router.post('/purchases/receptor/preview', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    return res.json(await purchases.previewReceptor(req.user.clientId, req.body?.xml));
  } catch (error) {
    return sendError(res, error, 'No se pudo leer el XML del proveedor.');
  }
});

router.post('/purchases/receptor', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    return res.status(201).json(await purchases.emitReceptor(req.user.clientId, req.user.id, req.body || {}));
  } catch (error) {
    return sendError(res, error, 'No se pudo enviar el mensaje receptor.');
  }
});

module.exports = router;
