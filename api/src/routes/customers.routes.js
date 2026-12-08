const express = require('express');
const { requireAuth } = require('../middleware/auth.middleware');
const { requireCsrf } = require('../middleware/csrf.middleware');
const { requireRoles, requireEffectiveClient, requireWritePermission, blockPlantCatalogChanges } = require('../middleware/roles.middleware');
const customersService = require('../services/customers.service');
const hacienda = require('../services/hacienda-taxpayer.service');

const router = express.Router();

router.use(requireAuth, requireRoles(['admin', 'superadmin', 'planta']), requireEffectiveClient, blockPlantCatalogChanges);

function sendError(error, res, next) {
  if (error.status) return res.status(error.status).json({ message: error.message });
  if (error.code === '23505') {
    const constraint = String(error.constraint || '');
    if (constraint.includes('identification')) {
      return res.status(409).json({ message: 'Ya existe un cliente con esa identificación.' });
    }
    if (constraint.includes('customer_calibers')) {
      return res.status(409).json({ message: 'Ese calibre de venta ya está en la ficha de este cliente.' });
    }
    return res.status(409).json({ message: 'Ya existe un cliente con ese código.' });
  }
  return next(error);
}

router.get('/', async (req, res, next) => {
  try {
    const rows = await customersService.listCustomers({
      clientId: req.user.clientId,
      search: req.query.search,
      status: req.query.status,
      limit: req.query.limit,
      offset: req.query.offset,
      detail: req.query.detail === '1' || req.query.detail === 'true',
    });
    return res.json(rows);
  } catch (error) {
    return sendError(error, res, next);
  }
});

router.get('/hacienda-lookup', async (req, res, next) => {
  try {
    const result = await hacienda.lookupTaxpayer({
      identification: req.query.identification,
      idType: req.query.idType || req.query.id_type,
    });
    return res.json(result);
  } catch (error) {
    return sendError(error, res, next);
  }
});

router.get('/associate-calibers', async (req, res, next) => {
  try {
    const rows = await customersService.listAssociateCalibers({
      clientId: req.user.clientId,
    });
    return res.json(rows);
  } catch (error) {
    return sendError(error, res, next);
  }
});

router.get('/:id', async (req, res, next) => {
  try {
    const row = await customersService.getCustomer({
      clientId: req.user.clientId,
      customerId: req.params.id,
    });
    if (!row) return res.status(404).json({ message: 'El cliente no existe.' });
    return res.json(row);
  } catch (error) {
    return sendError(error, res, next);
  }
});

router.post('/', requireCsrf, requireWritePermission, async (req, res, next) => {
  try {
    const row = await customersService.createCustomer({
      clientId: req.user.clientId,
      body: req.body || {},
    });
    return res.status(201).json(row);
  } catch (error) {
    return sendError(error, res, next);
  }
});

router.patch('/:id', requireCsrf, requireWritePermission, async (req, res, next) => {
  try {
    const row = await customersService.updateCustomer({
      clientId: req.user.clientId,
      customerId: req.params.id,
      body: req.body || {},
    });
    return res.json(row);
  } catch (error) {
    return sendError(error, res, next);
  }
});

module.exports = router;
