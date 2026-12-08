const express = require('express');
const { requireAuth } = require('../middleware/auth.middleware');
const { requireCsrf } = require('../middleware/csrf.middleware');
const {
  requireRoles,
  requireEffectiveClient,
  requireWritePermission,
  blockPlantCatalogChanges,
} = require('../middleware/roles.middleware');
const fruitTypesService = require('../services/fruit-types.service');

const router = express.Router();

router.use(requireAuth, requireRoles(['admin', 'superadmin', 'planta']), requireEffectiveClient, blockPlantCatalogChanges);

function sendError(res, error, logLabel, fallback) {
  if (error.status) return res.status(error.status).json({ message: error.message });
  console.error(logLabel, error);
  return res.status(500).json({ message: fallback });
}

router.get('/', async (req, res) => {
  try {
    const rows = await fruitTypesService.listFruitTypes({
      clientId: req.user.clientId,
      active: req.query.active,
      storageMode: req.query.storage_mode || null,
    });
    return res.json(rows);
  } catch (error) {
    return sendError(res, error, 'GET /fruit-types', 'No se pudieron cargar las frutas.');
  }
});

router.post('/', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    const row = await fruitTypesService.createFruitType({
      clientId: req.user.clientId,
      userId: req.user.id,
      name: req.body?.name,
      storageMode: req.body?.storage_mode ?? req.body?.storageMode,
      priceUnit: req.body?.price_unit ?? req.body?.priceUnit,
    });
    return res.status(201).json(row);
  } catch (error) {
    return sendError(res, error, 'POST /fruit-types', 'No se pudo crear la fruta.');
  }
});

router.patch('/:id', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    const row = await fruitTypesService.updateFruitType({
      clientId: req.user.clientId,
      id: req.params.id,
      userId: req.user.id,
      name: req.body?.name,
      storageMode: req.body?.storage_mode ?? req.body?.storageMode,
      priceUnit: req.body?.price_unit ?? req.body?.priceUnit,
    });
    return res.json(row);
  } catch (error) {
    return sendError(res, error, 'PATCH /fruit-types/:id', 'No se pudo actualizar la fruta.');
  }
});

router.patch('/:id/active', requireCsrf, requireWritePermission, async (req, res) => {
  const hasIsActive = Object.prototype.hasOwnProperty.call(req.body || {}, 'is_active');
  if (!hasIsActive || typeof req.body.is_active !== 'boolean') {
    return res.status(400).json({ message: 'is_active debe ser booleano.' });
  }
  try {
    const row = await fruitTypesService.setFruitTypeActive({
      clientId: req.user.clientId,
      id: req.params.id,
      userId: req.user.id,
      isActive: req.body.is_active,
    });
    return res.json(row);
  } catch (error) {
    return sendError(res, error, 'PATCH /fruit-types/:id/active', 'No se pudo cambiar el estado de la fruta.');
  }
});

module.exports = router;
