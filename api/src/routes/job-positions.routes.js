const express = require('express');
const { requireAuth } = require('../middleware/auth.middleware');
const { requireRoles, requireEffectiveClient } = require('../middleware/roles.middleware');
const jobPositionsService = require('../services/job-positions.service');

const router = express.Router();

router.use(requireAuth, requireRoles(['admin', 'superadmin']), requireEffectiveClient);

router.get('/', async (req, res, next) => {
  try {
    const rows = await jobPositionsService.listJobPositions({ active: req.query.active });
    return res.json(rows);
  } catch (e) {
    if (e.status) return res.status(e.status).json({ message: e.message });
    next(e);
  }
});

module.exports = router;
