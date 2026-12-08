const express = require('express');
const { requireAuth } = require('../middleware/auth.middleware');
const {
  requireRoles,
  requireEffectiveClient,
} = require('../middleware/roles.middleware');
const fiscalCatalog = require('../services/fiscal-catalog.service');

const router = express.Router();

router.use(requireAuth, requireRoles(['admin', 'superadmin']), requireEffectiveClient);

function sendError(res, error, logLabel, fallback) {
  if (error.status) return res.status(error.status).json({ message: error.message });
  console.error(logLabel, error);
  return res.status(500).json({ message: fallback });
}

router.get('/cabys', async (req, res) => {
  try {
    const rows = await fiscalCatalog.searchCabys(req.query.q);
    return res.json(rows);
  } catch (error) {
    return sendError(res, error, 'GET /fiscal/cabys', 'No se pudo buscar el CABYS.');
  }
});

router.get('/economic-activities', async (req, res) => {
  try {
    const rows = await fiscalCatalog.searchEconomicActivities(req.query.q);
    return res.json(rows);
  } catch (error) {
    return sendError(res, error, 'GET /fiscal/economic-activities', 'No se pudo buscar la actividad económica.');
  }
});

router.get('/cabys/:id/tax', async (req, res) => {
  try {
    const suggestion = await fiscalCatalog.getCabysSuggestion(req.params.id);
    return res.json(suggestion);
  } catch (error) {
    return sendError(res, error, 'GET /fiscal/cabys/:id/tax', 'No se pudo calcular el impuesto.');
  }
});

router.get('/taxes', async (req, res) => {
  try {
    const rows = await fiscalCatalog.listTaxes();
    return res.json(rows);
  } catch (error) {
    return sendError(res, error, 'GET /fiscal/taxes', 'No se pudieron cargar los impuestos.');
  }
});

router.get('/mag-categories', async (req, res) => {
  try {
    const rows = await fiscalCatalog.listMagCategories();
    return res.json(rows);
  } catch (error) {
    return sendError(res, error, 'GET /fiscal/mag-categories', 'No se pudieron cargar las categorías del MAG.');
  }
});

router.get('/mag-categories/:id/items', async (req, res) => {
  try {
    const rows = await fiscalCatalog.searchMagAnnex(req.params.id, req.query.q);
    return res.json(rows);
  } catch (error) {
    return sendError(res, error, 'GET /fiscal/mag-items', 'No se pudo buscar el anexo.');
  }
});

module.exports = router;
