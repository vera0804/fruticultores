const express = require('express');
const { requireAuth } = require('../middleware/auth.middleware');
const { requireCsrf } = require('../middleware/csrf.middleware');
const {
  requireRoles,
  requireEffectiveClient,
  requireWritePermission,
} = require('../middleware/roles.middleware');
const transport = require('../services/transport.service');

const units = express.Router();
const guides = express.Router();

units.use(requireAuth, requireRoles(['admin', 'superadmin']), requireEffectiveClient);
guides.use(requireAuth, requireRoles(['admin', 'superadmin']), requireEffectiveClient);

function sendError(res, error, fallback) {
  if (error.status) return res.status(error.status).json({ message: error.message });
  if (error.code === '23505') {
    const constraint = String(error.constraint || '');
    if (constraint === 'uq_transport_guides_number') {
      return res.status(409).json({ message: 'No se pudo asignar el número de guía. Intente de nuevo.' });
    }
    if (constraint === 'uq_transport_units_plate') {
      return res.status(409).json({ message: 'Ya existe una unidad con esa placa.' });
    }
    return res.status(409).json({ message: 'Ese dato ya existe.' });
  }
  console.error(fallback, error);
  return res.status(500).json({ message: fallback });
}

units.get('/', async (req, res) => {
  try {
    return res.json(await transport.listUnits({ clientId: req.user.clientId }));
  } catch (error) {
    return sendError(res, error, 'No se pudieron cargar las unidades.');
  }
});

units.post('/', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    const row = await transport.saveUnit({
      clientId: req.user.clientId,
      userId: req.user.id,
      body: req.body || {},
    });
    return res.status(201).json(row);
  } catch (error) {
    return sendError(res, error, 'No se pudo guardar la unidad.');
  }
});

units.patch('/:id', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    const row = await transport.saveUnit({
      clientId: req.user.clientId,
      userId: req.user.id,
      unitId: req.params.id,
      body: req.body || {},
    });
    return res.json(row);
  } catch (error) {
    return sendError(res, error, 'No se pudo guardar la unidad.');
  }
});

units.patch('/:id/active', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    const row = await transport.setUnitActive({
      clientId: req.user.clientId,
      userId: req.user.id,
      unitId: req.params.id,
      isActive: req.body?.is_active,
    });
    return res.json(row);
  } catch (error) {
    return sendError(res, error, 'No se pudo cambiar el estado de la unidad.');
  }
});

guides.get('/', async (req, res) => {
  try {
    return res.json(await transport.listGuides({ clientId: req.user.clientId }));
  } catch (error) {
    return sendError(res, error, 'No se pudieron cargar las guías.');
  }
});

guides.get('/drivers', async (req, res) => {
  try {
    return res.json(await transport.listDrivers({ clientId: req.user.clientId }));
  } catch (error) {
    return sendError(res, error, 'No se pudieron cargar los choferes.');
  }
});

guides.get('/picks', async (req, res) => {
  try {
    return res.json(await transport.listAvailablePicks({
      clientId: req.user.clientId,
      guideId: req.query.guideId || null,
    }));
  } catch (error) {
    return sendError(res, error, 'No se pudieron cargar los alistados.');
  }
});

guides.post('/', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    const row = await transport.saveGuide({
      clientId: req.user.clientId,
      userId: req.user.id,
      body: req.body || {},
    });
    return res.status(201).json(row);
  } catch (error) {
    return sendError(res, error, 'No se pudo guardar la guía.');
  }
});

guides.get('/:id', async (req, res) => {
  try {
    const row = await transport.getGuide({ clientId: req.user.clientId, guideId: req.params.id });
    if (!row) return res.status(404).json({ message: 'La guía no existe.' });
    return res.json(row);
  } catch (error) {
    return sendError(res, error, 'No se pudo abrir la guía.');
  }
});

guides.patch('/:id', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    const row = await transport.saveGuide({
      clientId: req.user.clientId,
      userId: req.user.id,
      guideId: req.params.id,
      body: req.body || {},
    });
    return res.json(row);
  } catch (error) {
    return sendError(res, error, 'No se pudo guardar la guía.');
  }
});

guides.post('/:id/void', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    const row = await transport.voidGuide({
      clientId: req.user.clientId,
      userId: req.user.id,
      guideId: req.params.id,
    });
    return res.json(row);
  } catch (error) {
    return sendError(res, error, 'No se pudo anular la guía.');
  }
});

module.exports = { units, guides };
