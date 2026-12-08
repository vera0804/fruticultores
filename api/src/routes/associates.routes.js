const express = require('express');
const { requireAuth } = require('../middleware/auth.middleware');
const { requireCsrf } = require('../middleware/csrf.middleware');
const {
  requireRoles,
  requireEffectiveClient,
  requireWritePermission,
  requirePlantOrAdminWrite,
  isPlantRole,
  hidePlantPersonalData,
} = require('../middleware/roles.middleware');
const associatesService = require('../services/associates.service');
const affiliation = require('../services/affiliation.service');

const router = express.Router();

router.use(requireAuth, requireRoles(['admin', 'superadmin', 'planta']), requireEffectiveClient, hidePlantPersonalData);
router.use((req, res, next) => {
  if (!isPlantRole(req.user)) return next();
  const method = String(req.method || '').toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    if (String(req.path || '').includes('/affiliation')) {
      return res.status(403).json({ message: 'Tu rol no puede ver saldos de afiliación.' });
    }
    return next();
  }
  if (method === 'POST' && req.path === '/') return next();
  return res.status(403).json({ message: 'Tu rol no puede modificar los asociados.' });
});

router.get('/', async (req, res) => {
  const includeInactive =
    String(req.query.include_inactive || req.query.includeInactive || '').toLowerCase() === 'true';
  try {
    const page = await associatesService.listAssociates({
      clientId: req.user.clientId,
      includeInactive,
      search: req.query.search,
      limit: req.query.limit,
      offset: req.query.offset,
    });
    return res.json(page);
  } catch (e) {
    if (e.status) return res.status(e.status).json({ message: e.message });
    console.error('GET /associates', e);
    return res.status(500).json({ message: 'No se pudieron cargar los asociados.' });
  }
});

router.get('/varieties', async (req, res) => {
  try {
    const rows = await associatesService.listActiveVarieties();
    return res.json(rows);
  } catch (e) {
    if (e.status) return res.status(e.status).json({ message: e.message });
    console.error('GET /associates/varieties', e);
    return res.status(500).json({ message: 'No se pudieron cargar las variedades.' });
  }
});

router.get('/:id/affiliation/pdf', async (req, res) => {
  try {
    const file = await affiliation.affiliationStatementPdf({
      clientId: req.user.clientId,
      associateId: req.params.id,
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    return res.send(file.pdf);
  } catch (e) {
    if (e.status) return res.status(e.status).json({ message: e.message });
    console.error('GET /associates/:id/affiliation/pdf', e);
    return res.status(500).json({ message: 'No se pudo generar el PDF de saldos de afiliación.' });
  }
});

router.get('/:id/affiliation', async (req, res) => {
  try {
    const row = await affiliation.getAccount({
      clientId: req.user.clientId,
      associateId: req.params.id,
    });
    return res.json(row);
  } catch (e) {
    if (e.status) return res.status(e.status).json({ message: e.message });
    console.error('GET /associates/:id/affiliation', e);
    return res.status(500).json({ message: 'No se pudo cargar la afiliación.' });
  }
});

router.post('/:id/affiliation/payments', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    const row = await affiliation.addPayment({
      clientId: req.user.clientId,
      associateId: req.params.id,
      body: req.body || {},
    });
    return res.json(row);
  } catch (e) {
    if (e.status) return res.status(e.status).json({ message: e.message });
    console.error('POST /associates/:id/affiliation/payments', e);
    return res.status(500).json({ message: 'No se pudo registrar el aporte.' });
  }
});

router.post('/:id/affiliation', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    const row = await affiliation.openAccount({
      clientId: req.user.clientId,
      associateId: req.params.id,
      body: req.body || {},
    });
    return res.status(201).json(row);
  } catch (e) {
    if (e.status) return res.status(e.status).json({ message: e.message });
    console.error('POST /associates/:id/affiliation', e);
    return res.status(500).json({ message: 'No se pudo abrir la cuenta de afiliación.' });
  }
});

router.get('/:id', async (req, res) => {
  try {
    const row = await associatesService.loadAssociate({
      associateId: req.params.id,
      clientId: req.user.clientId,
    });
    if (!row) return res.status(404).json({ message: 'Asociado no encontrado.' });
    return res.json(row);
  } catch (e) {
    if (e.status) return res.status(e.status).json({ message: e.message });
    console.error('GET /associates/:id', e);
    return res.status(500).json({ message: 'No se pudo cargar el asociado.' });
  }
});

router.post('/', requireCsrf, requirePlantOrAdminWrite, async (req, res) => {
  try {
    const row = await associatesService.createAssociate({
      clientId: req.user.clientId,
      userId: req.user.id,
      body: req.body || {},
    });
    return res.status(201).json(row);
  } catch (e) {
    if (e.status) return res.status(e.status).json({ message: e.message });
    console.error('POST /associates', e);
    return res.status(500).json({ message: 'No se pudo crear el asociado.' });
  }
});

router.patch('/:id', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    const row = await associatesService.updateAssociate({
      associateId: req.params.id,
      clientId: req.user.clientId,
      userId: req.user.id,
      body: req.body || {},
    });
    if (!row) return res.status(404).json({ message: 'Asociado no encontrado.' });
    return res.json(row);
  } catch (e) {
    if (e.status) return res.status(e.status).json({ message: e.message });
    console.error('PATCH /associates/:id', e);
    return res.status(500).json({ message: 'No se pudo actualizar el asociado.' });
  }
});

router.post('/:id/inactivate', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    const row = await associatesService.setAssociateActive({
      associateId: req.params.id,
      clientId: req.user.clientId,
      userId: req.user.id,
      isActive: false,
    });
    if (!row) return res.status(404).json({ message: 'Asociado no encontrado.' });
    return res.json(row);
  } catch (e) {
    if (e.status) return res.status(e.status).json({ message: e.message });
    console.error('POST /associates/:id/inactivate', e);
    return res.status(500).json({ message: 'No se pudo inactivar el asociado.' });
  }
});

router.post('/:id/activate', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    const row = await associatesService.setAssociateActive({
      associateId: req.params.id,
      clientId: req.user.clientId,
      userId: req.user.id,
      isActive: true,
    });
    if (!row) return res.status(404).json({ message: 'Asociado no encontrado.' });
    return res.json(row);
  } catch (e) {
    if (e.status) return res.status(e.status).json({ message: e.message });
    console.error('POST /associates/:id/activate', e);
    return res.status(500).json({ message: 'No se pudo activar el asociado.' });
  }
});

module.exports = router;
