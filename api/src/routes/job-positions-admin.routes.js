const express = require('express');
const { requireAuth } = require('../middleware/auth.middleware');
const { requireCsrf } = require('../middleware/csrf.middleware');
const { requireSuperadmin } = require('../middleware/roles.middleware');
const jobPositionsService = require('../services/job-positions.service');

const router = express.Router();

router.use(requireAuth, requireSuperadmin);

router.get('/', async (req, res, next) => {
  try {
    const rows = await jobPositionsService.listJobPositions({ active: req.query.active || 'all' });
    return res.json(rows);
  } catch (e) {
    if (e.status) return res.status(e.status).json({ message: e.message });
    next(e);
  }
});

router.post('/', requireCsrf, async (req, res, next) => {
  try {
    const row = await jobPositionsService.createJobPosition({
      userId: req.user.id,
      name: req.body?.name,
      sortOrder: req.body?.sort_order,
    });
    return res.status(201).json(row);
  } catch (e) {
    if (e.status) return res.status(e.status).json({ message: e.message });
    next(e);
  }
});

router.patch('/:id', requireCsrf, async (req, res, next) => {
  try {
    const body = req.body || {};
    const row = await jobPositionsService.updateJobPosition({
      positionId: req.params.id,
      userId: req.user.id,
      name: Object.prototype.hasOwnProperty.call(body, 'name') ? body.name : undefined,
      sortOrder: Object.prototype.hasOwnProperty.call(body, 'sort_order') ? body.sort_order : undefined,
    });
    if (!row) return res.status(404).json({ message: 'Puesto no encontrado.' });
    return res.json(row);
  } catch (e) {
    if (e.status) return res.status(e.status).json({ message: e.message });
    next(e);
  }
});

router.patch('/:id/active', requireCsrf, async (req, res, next) => {
  if (typeof req.body?.is_active !== 'boolean') {
    return res.status(400).json({ message: 'is_active debe ser booleano.' });
  }
  try {
    const row = await jobPositionsService.setJobPositionActive({
      positionId: req.params.id,
      userId: req.user.id,
      isActive: req.body.is_active,
    });
    if (!row) return res.status(404).json({ message: 'Puesto no encontrado.' });
    return res.json(row);
  } catch (e) {
    if (e.status) return res.status(e.status).json({ message: e.message });
    next(e);
  }
});

module.exports = router;
