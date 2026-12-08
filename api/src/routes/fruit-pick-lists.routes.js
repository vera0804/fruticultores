const express = require('express');
const { requireAuth } = require('../middleware/auth.middleware');
const { requireCsrf } = require('../middleware/csrf.middleware');
const { requireRoles, requireEffectiveClient, requireWritePermission, requirePlantOrAdminWrite, isPlantRole } = require('../middleware/roles.middleware');
const pickLists = require('../services/fruit-pick-list.service');

const router = express.Router();

router.use(requireAuth, requireRoles(['admin', 'superadmin', 'planta']), requireEffectiveClient);

router.get('/', async (req, res, next) => {
  try {
    const data = await pickLists.listPickLists({
      clientId: req.user.clientId,
      limit: req.query.limit,
      offset: req.query.offset,
      number: req.query.number,
      from: req.query.from,
      to: req.query.to,
      customerId: req.query.customer_id,
      status: req.query.status,
      responsible: req.query.responsible,
    });
    return res.json(data);
  } catch (error) {
    if (error.status) return res.status(error.status).json({ message: error.message });
    return next(error);
  }
});

router.post('/', requireCsrf, requirePlantOrAdminWrite, async (req, res, next) => {
  try {
    const row = await pickLists.savePickList({
      clientId: req.user.clientId,
      userId: req.user.id,
      body: req.body || {},
    });
    return res.status(201).json(row);
  } catch (error) {
    if (error.status) return res.status(error.status).json({ message: error.message });
    return next(error);
  }
});

router.get('/:id', async (req, res, next) => {
  try {
    const row = await pickLists.getPickList({
      clientId: req.user.clientId,
      pickId: req.params.id,
    });
    if (!row) return res.status(404).json({ message: 'Alistado no encontrado.' });
    return res.json(row);
  } catch (error) {
    if (error.status) return res.status(error.status).json({ message: error.message });
    return next(error);
  }
});

router.patch('/:id', requireCsrf, requirePlantOrAdminWrite, async (req, res, next) => {
  try {
    const row = await pickLists.savePickList({
      clientId: req.user.clientId,
      userId: req.user.id,
      pickId: req.params.id,
      body: req.body || {},
    });
    return res.json(row);
  } catch (error) {
    if (error.status) return res.status(error.status).json({ message: error.message });
    return next(error);
  }
});

router.post('/:id/reopen', requireCsrf, requireWritePermission, async (req, res, next) => {
  try {
    const row = await pickLists.reopenPickList({
      clientId: req.user.clientId,
      userId: req.user.id,
      pickId: req.params.id,
    });
    return res.json(row);
  } catch (error) {
    if (error.status) return res.status(error.status).json({ message: error.message });
    return next(error);
  }
});

router.post('/:id/void', requireCsrf, requireWritePermission, async (req, res, next) => {
  try {
    const row = await pickLists.voidPickList({
      clientId: req.user.clientId,
      userId: req.user.id,
      pickId: req.params.id,
    });
    return res.json(row);
  } catch (error) {
    if (error.status) return res.status(error.status).json({ message: error.message });
    return next(error);
  }
});

router.post('/:id/close', requireCsrf, requirePlantOrAdminWrite, async (req, res, next) => {
  try {
    if (isPlantRole(req.user) && req.body?.approve === true) {
      return res.status(403).json({ message: 'El alistado lo aprueba el administrador.' });
    }
    const row = await pickLists.closePickList({
      clientId: req.user.clientId,
      userId: req.user.id,
      pickId: req.params.id,
      body: req.body || {},
      plantHold: isPlantRole(req.user),
    });
    return res.json(row);
  } catch (error) {
    if (error.status) return res.status(error.status).json({ message: error.message });
    return next(error);
  }
});

router.delete('/:id', requireCsrf, requireWritePermission, async (req, res, next) => {
  try {
    const row = await pickLists.deletePickList({
      clientId: req.user.clientId,
      pickId: req.params.id,
    });
    return res.json(row);
  } catch (error) {
    if (error.status) return res.status(error.status).json({ message: error.message });
    return next(error);
  }
});

module.exports = router;
