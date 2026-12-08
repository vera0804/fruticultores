const express = require('express');
const { requireAuth } = require('../middleware/auth.middleware');
const { requireCsrf } = require('../middleware/csrf.middleware');
const {
  requireRoles,
  requireEffectiveClient,
  requireWritePermission,
  blockPlantCatalogChanges,
} = require('../middleware/roles.middleware');
const coldRoomsService = require('../services/cold-rooms.service');

const router = express.Router();

router.use(requireAuth, requireRoles(['admin', 'superadmin', 'planta']), requireEffectiveClient, blockPlantCatalogChanges);

function sendError(res, error, logLabel, fallback) {
  if (error.status) return res.status(error.status).json({ message: error.message });
  console.error(logLabel, error);
  return res.status(500).json({ message: fallback });
}

router.get('/', async (req, res) => {
  try {
    const rows = await coldRoomsService.listColdRooms({
      clientId: req.user.clientId,
      active: req.query.active,
    });
    return res.json(rows);
  } catch (error) {
    return sendError(res, error, 'GET /cold-rooms', 'No se pudieron cargar las cámaras.');
  }
});

router.post('/', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    const row = await coldRoomsService.createColdRoom({
      clientId: req.user.clientId,
      userId: req.user.id,
      name: req.body?.name,
    });
    return res.status(201).json(row);
  } catch (error) {
    return sendError(res, error, 'POST /cold-rooms', 'No se pudo crear la cámara.');
  }
});

router.patch('/:id', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    const row = await coldRoomsService.updateColdRoom({
      clientId: req.user.clientId,
      id: req.params.id,
      userId: req.user.id,
      name: req.body?.name,
    });
    return res.json(row);
  } catch (error) {
    return sendError(res, error, 'PATCH /cold-rooms/:id', 'No se pudo actualizar la cámara.');
  }
});

router.patch('/:id/active', requireCsrf, requireWritePermission, async (req, res) => {
  const hasIsActive = Object.prototype.hasOwnProperty.call(req.body || {}, 'is_active');
  if (!hasIsActive || typeof req.body.is_active !== 'boolean') {
    return res.status(400).json({ message: 'is_active debe ser booleano.' });
  }
  try {
    const row = await coldRoomsService.setColdRoomActive({
      clientId: req.user.clientId,
      id: req.params.id,
      userId: req.user.id,
      isActive: req.body.is_active,
    });
    return res.json(row);
  } catch (error) {
    return sendError(res, error, 'PATCH /cold-rooms/:id/active', 'No se pudo cambiar el estado de la cámara.');
  }
});

module.exports = router;
