const express = require('express');
const { requireAuth } = require('../middleware/auth.middleware');
const { requireCsrf } = require('../middleware/csrf.middleware');
const { requireRoles, requireEffectiveClient, requireWritePermission, requirePlantOrAdminWrite, isPlantRole, hidePlantPrices, hidePlantPersonalData } = require('../middleware/roles.middleware');
const selectionService = require('../services/fruit-selection.service');

const router = express.Router();

router.use(requireAuth, requireRoles(['admin', 'superadmin', 'planta']), requireEffectiveClient, hidePlantPrices({ dropTotal: true }), hidePlantPersonalData);

router.get('/', async (req, res, next) => {
  try {
    const data = await selectionService.listSelection({ clientId: req.user.clientId });
    return res.json(data);
  } catch (error) {
    if (error.status) return res.status(error.status).json({ message: error.message });
    next(error);
  }
});

router.get('/lots/:lotId', async (req, res, next) => {
  try {
    const row = await selectionService.getLotForSelection({
      clientId: req.user.clientId,
      lotId: req.params.lotId,
    });
    if (!row) return res.status(404).json({ message: 'Lote no encontrado.' });
    return res.json(row);
  } catch (error) {
    if (error.status) return res.status(error.status).json({ message: error.message });
    next(error);
  }
});

router.post('/lots/:lotId/reset', requireCsrf, requirePlantOrAdminWrite, async (req, res, next) => {
  try {
    const saved = await selectionService.resetSelectionDraft({
      clientId: req.user.clientId,
      userId: req.user.id,
      lotId: req.params.lotId,
    });
    const lot = await selectionService.getLotForSelection({
      clientId: req.user.clientId,
      lotId: saved.lotId,
    });
    return res.json({ lot });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ message: error.message });
    next(error);
  }
});

router.post('/', requireCsrf, requirePlantOrAdminWrite, async (req, res, next) => {
  try {
    if (isPlantRole(req.user) && (req.body?.close === true || req.body?.close === 'true')) {
      return res.status(403).json({ message: 'La preselección la aprueba el administrador.' });
    }
    const saved = await selectionService.saveSelection({
      clientId: req.user.clientId,
      userId: req.user.id,
      body: req.body || {},
    });
    if (saved.closed) {
      const receipt = await selectionService.getReceipt({
        clientId: req.user.clientId,
        receiptId: saved.receiptId,
      });
      return res.status(201).json({ closed: true, receipt });
    }
    const lot = await selectionService.getLotForSelection({
      clientId: req.user.clientId,
      lotId: saved.lotId,
    });
    return res.json({ closed: false, lot });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ message: error.message });
    if (error.code === '23505') {
      return res.status(409).json({ message: 'Este lote ya tiene recibo de selección.' });
    }
    next(error);
  }
});

router.patch('/:id', requireCsrf, requireWritePermission, async (req, res, next) => {
  try {
    const saved = await selectionService.updateSelection({
      clientId: req.user.clientId,
      userId: req.user.id,
      receiptId: req.params.id,
      body: req.body || {},
    });
    const receipt = await selectionService.getReceipt({
      clientId: req.user.clientId,
      receiptId: saved.receiptId,
    });
    return res.json({ receipt });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ message: error.message });
    next(error);
  }
});

router.post('/:id/void', requireCsrf, requireWritePermission, async (req, res, next) => {
  try {
    const saved = await selectionService.voidSelection({
      clientId: req.user.clientId,
      userId: req.user.id,
      receiptId: req.params.id,
    });
    return res.json(saved);
  } catch (error) {
    if (error.status) return res.status(error.status).json({ message: error.message });
    next(error);
  }
});

router.get('/:id/pdf', async (req, res, next) => {
  try {
    if (isPlantRole(req.user)) {
      return res.status(403).json({ message: 'Tu rol no puede ver el recibo con precios.' });
    }
    const file = await selectionService.receiptPdf({
      clientId: req.user.clientId,
      receiptId: req.params.id,
    });
    if (!file) return res.status(404).json({ message: 'Recibo no encontrado.' });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    return res.send(file.pdf);
  } catch (error) {
    if (error.status) return res.status(error.status).json({ message: error.message });
    next(error);
  }
});

router.get('/:id', async (req, res, next) => {
  try {
    const row = await selectionService.getReceipt({
      clientId: req.user.clientId,
      receiptId: req.params.id,
    });
    if (!row) return res.status(404).json({ message: 'Recibo no encontrado.' });
    return res.json(row);
  } catch (error) {
    if (error.status) return res.status(error.status).json({ message: error.message });
    next(error);
  }
});

module.exports = router;
