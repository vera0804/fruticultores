const express = require('express');
const { requireAuth } = require('../middleware/auth.middleware');
const { requireCsrf } = require('../middleware/csrf.middleware');
const {
  requireRoles,
  requireEffectiveClient,
  requireWritePermission,
} = require('../middleware/roles.middleware');
const fruitInventoryService = require('../services/fruit-inventory.service');
const fruitInventoryCountService = require('../services/fruit-inventory-count.service');

const router = express.Router();

router.use(requireAuth, requireRoles(['admin', 'superadmin']), requireEffectiveClient);

function sendError(res, error, logLabel, fallback) {
  if (error.status) return res.status(error.status).json({ message: error.message });
  console.error(logLabel, error);
  return res.status(500).json({ message: fallback });
}

router.get('/summary', async (req, res) => {
  try {
    const summary = await fruitInventoryService.listSummary({ clientId: req.user.clientId });
    return res.json(summary);
  } catch (error) {
    return sendError(res, error, 'GET /fruit-inventory/summary', 'No se pudo cargar la fruta.');
  }
});

router.get('/reclassify', async (req, res) => {
  try {
    const options = await fruitInventoryService.reclassifyOptions({
      clientId: req.user.clientId,
      fruitTypeId: req.query.fruit_type_id,
    });
    return res.json(options);
  } catch (error) {
    return sendError(res, error, 'GET /fruit-inventory/reclassify', 'No se pudieron cargar los calibres.');
  }
});

router.get('/counts', async (req, res) => {
  try {
    const counts = await fruitInventoryCountService.listCounts({
      clientId: req.user.clientId,
      role: req.user.role,
      fruitTypeId: req.query.fruit_type_id,
    });
    return res.json(counts);
  } catch (error) {
    return sendError(res, error, 'GET /fruit-inventory/counts', 'No se pudo cargar el inventario.');
  }
});

router.post('/counts', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    const opened = await fruitInventoryCountService.openCount({
      clientId: req.user.clientId,
      userId: req.user.id,
      role: req.user.role,
      fruitTypeId: req.body?.fruitTypeId ?? req.body?.fruit_type_id,
    });
    return res.status(201).json(opened);
  } catch (error) {
    return sendError(res, error, 'POST /fruit-inventory/counts', 'No se pudo abrir el inventario.');
  }
});

router.put('/counts/:id', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    const saved = await fruitInventoryCountService.saveCount({
      clientId: req.user.clientId,
      role: req.user.role,
      countId: req.params.id,
      body: req.body || {},
    });
    return res.json(saved);
  } catch (error) {
    return sendError(res, error, 'PUT /fruit-inventory/counts/:id', 'No se pudo guardar el inventario.');
  }
});

router.post('/counts/:id/close', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    const closed = await fruitInventoryCountService.closeCount({
      clientId: req.user.clientId,
      userId: req.user.id,
      role: req.user.role,
      countId: req.params.id,
      body: req.body || {},
    });
    if (closed.stale) return res.status(409).json({ message: closed.message, count: closed.count });
    return res.json(closed.count);
  } catch (error) {
    return sendError(res, error, 'POST /fruit-inventory/counts/:id/close', 'No se pudo cerrar el inventario.');
  }
});

router.post('/reclassify', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    const saved = await fruitInventoryService.reclassify({
      clientId: req.user.clientId,
      userId: req.user.id,
      body: req.body || {},
    });
    return res.status(201).json(saved);
  } catch (error) {
    return sendError(res, error, 'POST /fruit-inventory/reclassify', 'No se pudo recalificar el inventario.');
  }
});

router.get('/stock', async (req, res) => {
  try {
    const detail = await fruitInventoryService.listStock({
      clientId: req.user.clientId,
      classification: req.query.classification,
      fruitTypeId: req.query.fruit_type_id,
    });
    return res.json(detail);
  } catch (error) {
    return sendError(res, error, 'GET /fruit-inventory/stock', 'No se pudo cargar el detalle.');
  }
});

router.get('/lots/:id/distribution', async (req, res) => {
  try {
    const detail = await fruitInventoryService.getLotDistribution({
      clientId: req.user.clientId,
      lotId: req.params.id,
    });
    return res.json(detail);
  } catch (error) {
    return sendError(res, error, 'GET /fruit-inventory/lots/:id/distribution', 'No se pudo cargar la distribución del lote.');
  }
});

router.patch('/lots/:id', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    const row = await fruitInventoryService.updateLot({
      clientId: req.user.clientId,
      userId: req.user.id,
      lotId: req.params.id,
      body: req.body || {},
    });
    return res.json(row);
  } catch (error) {
    return sendError(res, error, 'PATCH /fruit-inventory/lots/:id', 'No se pudo corregir el lote.');
  }
});

router.delete('/lots/:id', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    const row = await fruitInventoryService.deleteLot({
      clientId: req.user.clientId,
      lotId: req.params.id,
    });
    return res.json(row);
  } catch (error) {
    return sendError(res, error, 'DELETE /fruit-inventory/lots/:id', 'No se pudo eliminar el lote.');
  }
});

router.post('/lots/:id/classify', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    const row = await fruitInventoryService.transfer({
      clientId: req.user.clientId,
      userId: req.user.id,
      lotId: req.params.id,
      body: req.body || {},
      action: 'classify',
    });
    return res.json(row);
  } catch (error) {
    return sendError(res, error, 'POST /fruit-inventory/lots/:id/classify', 'No se pudo clasificar la fruta.');
  }
});

router.post('/lots/:id/move', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    const row = await fruitInventoryService.transfer({
      clientId: req.user.clientId,
      userId: req.user.id,
      lotId: req.params.id,
      body: req.body || {},
      action: 'move',
    });
    return res.json(row);
  } catch (error) {
    return sendError(res, error, 'POST /fruit-inventory/lots/:id/move', 'No se pudo mover la fruta.');
  }
});

router.post('/lots/:id/unclassify', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    const row = await fruitInventoryService.transfer({
      clientId: req.user.clientId,
      userId: req.user.id,
      lotId: req.params.id,
      body: req.body || {},
      action: 'unclassify',
    });
    return res.json(row);
  } catch (error) {
    return sendError(res, error, 'POST /fruit-inventory/lots/:id/unclassify', 'No se pudo devolver la fruta a sin clasificar.');
  }
});

module.exports = router;
