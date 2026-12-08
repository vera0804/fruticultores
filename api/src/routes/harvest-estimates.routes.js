const express = require('express');
const { requireAuth } = require('../middleware/auth.middleware');
const { requireCsrf } = require('../middleware/csrf.middleware');
const {
  requireRoles,
  requireEffectiveClient,
  requireWritePermission,
} = require('../middleware/roles.middleware');
const harvestEstimatesService = require('../services/harvest-estimates.service');

const router = express.Router();

router.use(requireAuth, requireRoles(['admin', 'superadmin']), requireEffectiveClient);

function sendError(res, error, logLabel, fallback) {
  if (error.status) return res.status(error.status).json({ message: error.message });
  console.error(logLabel, error);
  return res.status(500).json({ message: fallback });
}

router.get('/periods', async (req, res) => {
  try {
    const rows = await harvestEstimatesService.listPeriods({ clientId: req.user.clientId });
    return res.json(rows);
  } catch (error) {
    return sendError(res, error, 'GET /harvest-estimates/periods', 'No se pudieron cargar los períodos.');
  }
});

router.post('/periods', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    const row = await harvestEstimatesService.createPeriod({
      clientId: req.user.clientId,
      userId: req.user.id,
      body: req.body || {},
    });
    return res.status(201).json(row);
  } catch (error) {
    return sendError(res, error, 'POST /harvest-estimates/periods', 'No se pudo crear el período.');
  }
});

router.get('/periods/:id', async (req, res) => {
  try {
    const detail = await harvestEstimatesService.getPeriodDetail({
      periodId: req.params.id,
      clientId: req.user.clientId,
    });
    return res.json(detail);
  } catch (error) {
    return sendError(res, error, 'GET /harvest-estimates/periods/:id', 'No se pudo cargar el período.');
  }
});

router.patch('/periods/:id', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    const row = await harvestEstimatesService.updatePeriod({
      periodId: req.params.id,
      clientId: req.user.clientId,
      userId: req.user.id,
      body: req.body || {},
    });
    return res.json(row);
  } catch (error) {
    return sendError(res, error, 'PATCH /harvest-estimates/periods/:id', 'No se pudo actualizar el período.');
  }
});

router.delete('/periods/:id', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    const row = await harvestEstimatesService.deletePeriod({
      periodId: req.params.id,
      clientId: req.user.clientId,
    });
    return res.json(row);
  } catch (error) {
    return sendError(res, error, 'DELETE /harvest-estimates/periods/:id', 'No se pudo eliminar el período.');
  }
});

router.put('/periods/:id/general', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    const detail = await harvestEstimatesService.saveGeneral({
      periodId: req.params.id,
      clientId: req.user.clientId,
      userId: req.user.id,
      body: req.body || {},
    });
    return res.json(detail);
  } catch (error) {
    return sendError(res, error, 'PUT /harvest-estimates/periods/:id/general', 'No se pudo guardar la estimación general.');
  }
});

router.post('/periods/:id/general/calculate', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    const detail = await harvestEstimatesService.calculateGeneral({
      periodId: req.params.id,
      clientId: req.user.clientId,
      userId: req.user.id,
    });
    return res.json(detail);
  } catch (error) {
    return sendError(
      res,
      error,
      'POST /harvest-estimates/periods/:id/general/calculate',
      'No se pudo calcular la estimación general.'
    );
  }
});

router.put('/periods/:id/associates/:associateId', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    const detail = await harvestEstimatesService.saveAssociate({
      periodId: req.params.id,
      clientId: req.user.clientId,
      userId: req.user.id,
      associateId: req.params.associateId,
      body: req.body || {},
    });
    return res.json(detail);
  } catch (error) {
    return sendError(
      res,
      error,
      'PUT /harvest-estimates/periods/:id/associates/:associateId',
      'No se pudo guardar la estimación del asociado.'
    );
  }
});

router.post(
  '/periods/:id/associates/:associateId/calculate',
  requireCsrf,
  requireWritePermission,
  async (req, res) => {
    try {
      const detail = await harvestEstimatesService.calculateAssociate({
        periodId: req.params.id,
        clientId: req.user.clientId,
        userId: req.user.id,
        associateId: req.params.associateId,
      });
      return res.json(detail);
    } catch (error) {
      return sendError(
        res,
        error,
        'POST /harvest-estimates/periods/:id/associates/:associateId/calculate',
        'No se pudo calcular la estimación del asociado.'
      );
    }
  }
);

router.put('/periods/:id/farms/:farmId', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    const detail = await harvestEstimatesService.saveFarm({
      periodId: req.params.id,
      clientId: req.user.clientId,
      userId: req.user.id,
      farmId: req.params.farmId,
      body: req.body || {},
    });
    return res.json(detail);
  } catch (error) {
    return sendError(
      res,
      error,
      'PUT /harvest-estimates/periods/:id/farms/:farmId',
      'No se pudo guardar la estimación de la finca.'
    );
  }
});

module.exports = router;
