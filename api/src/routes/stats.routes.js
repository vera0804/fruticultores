const express = require('express');
const { requireAuth } = require('../middleware/auth.middleware');
const { requireRoles, requireEffectiveClient } = require('../middleware/roles.middleware');
const operationStats = require('../services/operation-stats.service');

const router = express.Router();

router.get(
  '/operation',
  requireAuth,
  requireRoles(['admin', 'superadmin']),
  requireEffectiveClient,
  async (req, res, next) => {
    try {
      const data = await operationStats.getOperationStats({
        clientId: req.user.clientId,
        query: req.query,
      });
      return res.json(data);
    } catch (error) {
      if (error.status) return res.status(error.status).json({ message: error.message });
      next(error);
    }
  }
);

module.exports = router;
