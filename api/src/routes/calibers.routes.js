const express = require('express');
const { requireAuth } = require('../middleware/auth.middleware');
const { requireCsrf } = require('../middleware/csrf.middleware');
const { requireRoles, requireEffectiveClient, requireWritePermission, blockPlantCatalogChanges, hidePlantPrices } = require('../middleware/roles.middleware');
const calibersService = require('../services/calibers.service');

const router = express.Router();

router.use(requireAuth, requireRoles(['admin', 'superadmin', 'planta']), requireEffectiveClient, blockPlantCatalogChanges, hidePlantPrices());

router.get('/periods', async (req, res) => {
  try {
    const rows = await calibersService.listPeriods({
      clientId: req.user.clientId,
      fruitTypeId: req.query.fruit_type_id,
    });
    return res.json(rows);
  } catch (e) {
    if (e.status) return res.status(e.status).json({ message: e.message });
    console.error('GET /calibers/periods', e);
    return res.status(500).json({ message: 'No se pudieron cargar los períodos.' });
  }
});

router.post('/periods', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    const row = await calibersService.createPeriod({
      clientId: req.user.clientId,
      fruitTypeId: req.body?.fruit_type_id,
      startsOn: req.body?.starts_on,
      endsOn: req.body?.ends_on,
    });
    return res.status(201).json(row);
  } catch (e) {
    if (e.status) return res.status(e.status).json({ message: e.message });
    console.error('POST /calibers/periods', e);
    return res.status(500).json({ message: 'No se pudo crear el período.' });
  }
});

router.patch('/periods/:id', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    const row = await calibersService.updatePeriod({
      id: req.params.id,
      clientId: req.user.clientId,
      startsOn: req.body?.starts_on,
      endsOn: req.body?.ends_on,
    });
    if (!row) return res.status(404).json({ message: 'Período no encontrado.' });
    return res.json(row);
  } catch (e) {
    if (e.status) return res.status(e.status).json({ message: e.message });
    console.error('PATCH /calibers/periods/:id', e);
    return res.status(500).json({ message: 'No se pudo actualizar el período.' });
  }
});

router.get('/catalog', async (req, res) => {
  try {
    const names = calibersService.AVOCADO_CALIBER_CATALOG;
    const periodId = String(req.query.period_id || '').trim();
    if (!periodId) return res.json({ names, missing: names });
    const rows = await calibersService.listCalibers({
      clientId: req.user.clientId,
      includeInactive: true,
      periodId,
    });
    const taken = new Set(rows.map((row) => String(row.name || '').trim().toLowerCase()));
    return res.json({
      names,
      missing: names.filter((name) => !taken.has(name.toLowerCase())),
    });
  } catch (e) {
    if (e.status) return res.status(e.status).json({ message: e.message });
    console.error('GET /calibers/catalog', e);
    return res.status(500).json({ message: 'No se pudo cargar el catálogo de calibres.' });
  }
});

router.post('/periods/:id/catalog', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    const result = await calibersService.preloadCatalog({
      clientId: req.user.clientId,
      periodId: req.params.id,
    });
    return res.json(result);
  } catch (e) {
    if (e.status) return res.status(e.status).json({ message: e.message });
    console.error('POST /calibers/periods/:id/catalog', e);
    return res.status(500).json({ message: 'No se pudo cargar el catálogo en el período.' });
  }
});

router.get('/', async (req, res) => {
  try {
    const includeInactive = String(req.query.include_inactive || '').toLowerCase() === 'true';
    const rows = await calibersService.listCalibers({
      clientId: req.user.clientId,
      includeInactive,
      search: req.query.search,
      periodId: req.query.period_id || null,
    });
    return res.json(rows);
  } catch (e) {
    if (e.status) return res.status(e.status).json({ message: e.message });
    console.error('GET /calibers', e);
    return res.status(500).json({ message: 'No se pudieron cargar los calibres.' });
  }
});

router.get('/:id', async (req, res) => {
  try {
    const row = await calibersService.getCaliberById({
      id: req.params.id,
      clientId: req.user.clientId,
    });
    if (!row) return res.status(404).json({ message: 'Calibre no encontrado.' });
    return res.json(row);
  } catch (e) {
    if (e.status) return res.status(e.status).json({ message: e.message });
    console.error('GET /calibers/:id', e);
    return res.status(500).json({ message: 'No se pudo cargar el calibre.' });
  }
});

router.post('/', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    const row = await calibersService.createCaliber({
      clientId: req.user.clientId,
      ...(req.body || {}),
    });
    return res.status(201).json(row);
  } catch (e) {
    if (e.status) return res.status(e.status).json({ message: e.message });
    console.error('POST /calibers', e);
    return res.status(500).json({ message: 'No se pudo crear el calibre.' });
  }
});

router.patch('/:id', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    const row = await calibersService.updateCaliber({
      id: req.params.id,
      clientId: req.user.clientId,
      ...(req.body || {}),
    });
    if (!row) return res.status(404).json({ message: 'Calibre no encontrado.' });
    return res.json(row);
  } catch (e) {
    if (e.status) return res.status(e.status).json({ message: e.message });
    console.error('PATCH /calibers/:id', e);
    return res.status(500).json({ message: 'No se pudo actualizar el calibre.' });
  }
});

router.delete('/:id', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    const row = await calibersService.deleteCaliber({
      id: req.params.id,
      clientId: req.user.clientId,
    });
    if (!row) return res.status(404).json({ message: 'Calibre no encontrado.' });
    return res.json({ ok: true });
  } catch (e) {
    if (e.status) return res.status(e.status).json({ message: e.message });
    console.error('DELETE /calibers/:id', e);
    return res.status(500).json({ message: 'No se pudo quitar el calibre.' });
  }
});

router.patch('/:id/active', requireCsrf, requireWritePermission, async (req, res) => {
  const hasIsActive = Object.prototype.hasOwnProperty.call(req.body || {}, 'is_active');
  if (!hasIsActive || typeof req.body.is_active !== 'boolean') {
    return res.status(400).json({ message: 'is_active debe ser booleano.' });
  }
  try {
    const row = await calibersService.setCaliberActive({
      id: req.params.id,
      clientId: req.user.clientId,
      isActive: req.body.is_active,
    });
    if (!row) return res.status(404).json({ message: 'Calibre no encontrado.' });
    return res.json(row);
  } catch (e) {
    if (e.status) return res.status(e.status).json({ message: e.message });
    console.error('PATCH /calibers/:id/active', e);
    return res.status(500).json({ message: 'No se pudo actualizar el estado del calibre.' });
  }
});

module.exports = router;

