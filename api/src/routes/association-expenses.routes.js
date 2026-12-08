const express = require('express');
const { requireAuth } = require('../middleware/auth.middleware');
const { requireCsrf } = require('../middleware/csrf.middleware');
const { requireRoles, requireEffectiveClient } = require('../middleware/roles.middleware');
const service = require('../services/association-expenses.service');

const router = express.Router();
router.use(requireAuth, requireRoles(['admin', 'superadmin']), requireEffectiveClient);

function sendError(res, next, error) {
  if (error.status) return res.status(error.status).json({ message: error.message });
  return next(error);
}

router.get('/', async (req, res, next) => {
  try {
    const includeInactive = String(req.query.include_inactive || '') === 'true';
    const data = await service.listHistory({
      clientId: req.user.clientId,
      month: req.query.month,
      categoryId: req.query.category_id || req.query.categoryId || '',
      includeInactive,
      limit: req.query.limit,
      offset: req.query.offset,
    });
    return res.json(data);
  } catch (error) {
    return sendError(res, next, error);
  }
});

router.get('/:id', async (req, res, next) => {
  try {
    const row = await service.getExpense({ clientId: req.user.clientId, id: req.params.id });
    if (!row) return res.status(404).json({ message: 'El gasto no existe.' });
    return res.json(row);
  } catch (error) {
    return sendError(res, next, error);
  }
});

router.post('/', requireCsrf, async (req, res, next) => {
  try {
    const row = await service.createExpense({
      clientId: req.user.clientId,
      userId: req.user.id,
      body: req.body || {},
    });
    return res.status(201).json(row);
  } catch (error) {
    return sendError(res, next, error);
  }
});

router.patch('/:id', requireCsrf, async (req, res, next) => {
  try {
    const row = await service.updateExpense({
      clientId: req.user.clientId,
      userId: req.user.id,
      id: req.params.id,
      body: req.body || {},
    });
    if (!row) return res.status(404).json({ message: 'El gasto no existe.' });
    return res.json(row);
  } catch (error) {
    return sendError(res, next, error);
  }
});

router.patch('/:id/active', requireCsrf, async (req, res, next) => {
  try {
    const row = await service.setExpenseActive({
      clientId: req.user.clientId,
      userId: req.user.id,
      id: req.params.id,
      isActive: req.body?.is_active,
    });
    if (!row) return res.status(404).json({ message: 'El gasto no existe.' });
    return res.json(row);
  } catch (error) {
    return sendError(res, next, error);
  }
});

module.exports = router;
