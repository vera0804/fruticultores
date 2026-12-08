const express = require('express');
const { requireAuth } = require('../middleware/auth.middleware');
const { requireCsrf } = require('../middleware/csrf.middleware');
const { requireRoles, requireEffectiveClient, requireWritePermission } = require('../middleware/roles.middleware');
const affiliation = require('../services/affiliation.service');

const router = express.Router();

router.use(requireAuth, requireRoles(['admin', 'superadmin']), requireEffectiveClient);

router.get('/', async (req, res, next) => {
  try {
    const rows = await affiliation.listPeriods({ clientId: req.user.clientId });
    return res.json(rows);
  } catch (error) {
    if (error.status) return res.status(error.status).json({ message: error.message });
    return next(error);
  }
});

router.patch('/:id', requireCsrf, requireWritePermission, async (req, res, next) => {
  try {
    const row = await affiliation.updatePeriod({
      clientId: req.user.clientId,
      periodId: req.params.id,
      body: req.body || {},
    });
    return res.json(row);
  } catch (error) {
    if (error.status) return res.status(error.status).json({ message: error.message });
    return next(error);
  }
});

router.post('/', requireCsrf, requireWritePermission, async (req, res, next) => {
  try {
    const row = await affiliation.createPeriod({ clientId: req.user.clientId, body: req.body || {} });
    return res.status(201).json(row);
  } catch (error) {
    if (error.status) return res.status(error.status).json({ message: error.message });
    return next(error);
  }
});

module.exports = router;
