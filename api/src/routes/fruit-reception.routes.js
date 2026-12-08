const express = require('express');
const { requireAuth } = require('../middleware/auth.middleware');
const { requireCsrf } = require('../middleware/csrf.middleware');
const { requireRoles, requireEffectiveClient, requireWritePermission, requirePlantOrAdminWrite, hidePlantPersonalData } = require('../middleware/roles.middleware');
const receptionService = require('../services/fruit-reception.service');

const router = express.Router();

router.use(requireAuth, requireRoles(['admin', 'superadmin', 'planta']), requireEffectiveClient, hidePlantPersonalData);

router.get('/', async (req, res, next) => {
  try {
    const page = await receptionService.listReceptions({
      clientId: req.user.clientId,
      limit: req.query.limit,
      offset: req.query.offset,
      date: req.query.date,
      code: req.query.code,
      fruitId: req.query.fruit_id,
      associate: req.query.associate,
      responsible: req.query.responsible,
      status: req.query.status,
    });
    return res.json(page);
  } catch (error) {
    if (error.status) return res.status(error.status).json({ message: error.message });
    next(error);
  }
});

router.get('/:id', async (req, res, next) => {
  try {
    const row = await receptionService.getReception({
      clientId: req.user.clientId,
      receptionId: req.params.id,
    });
    if (!row) return res.status(404).json({ message: 'Recepción no encontrada.' });
    return res.json(row);
  } catch (error) {
    if (error.status) return res.status(error.status).json({ message: error.message });
    next(error);
  }
});

router.patch('/:id', requireCsrf, requirePlantOrAdminWrite, async (req, res, next) => {
  try {
    const row = await receptionService.updateReception({
      clientId: req.user.clientId,
      userId: req.user.id,
      receptionId: req.params.id,
      body: req.body || {},
    });
    return res.json(row);
  } catch (error) {
    if (error.status) return res.status(error.status).json({ message: error.message });
    next(error);
  }
});

router.post('/:id/void', requireCsrf, requireWritePermission, async (req, res, next) => {
  try {
    const row = await receptionService.voidReception({
      clientId: req.user.clientId,
      userId: req.user.id,
      receptionId: req.params.id,
    });
    return res.json(row);
  } catch (error) {
    if (error.status) return res.status(error.status).json({ message: error.message });
    next(error);
  }
});

router.post('/', requireCsrf, requirePlantOrAdminWrite, async (req, res, next) => {
  try {
    const row = await receptionService.createReception({
      clientId: req.user.clientId,
      userId: req.user.id,
      body: req.body || {},
    });
    return res.status(201).json(row);
  } catch (error) {
    if (error.status) return res.status(error.status).json({ message: error.message });
    if (error.code === '23505') {
      return res.status(409).json({ message: 'Ese número de recepción ya existe. Intente de nuevo.' });
    }
    next(error);
  }
});

module.exports = router;
