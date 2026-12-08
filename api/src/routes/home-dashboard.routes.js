const express = require('express');
const { requireAuth } = require('../middleware/auth.middleware');
const { requireRoles, requireEffectiveClient } = require('../middleware/roles.middleware');
const service = require('../services/home-dashboard.service');

const router = express.Router();

router.get(
  '/',
  requireAuth,
  requireRoles(['admin', 'superadmin']),
  requireEffectiveClient,
  async (req, res, next) => {
    try {
      const data = await service.getHomeDashboard({ clientId: req.user.clientId });
      return res.json(data);
    } catch (error) {
      if (error.status) return res.status(error.status).json({ message: error.message });
      next(error);
    }
  }
);

module.exports = router;
