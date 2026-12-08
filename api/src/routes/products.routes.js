const express = require('express');
const { requireAuth } = require('../middleware/auth.middleware');
const { requireCsrf } = require('../middleware/csrf.middleware');
const {
  requireRoles,
  requireEffectiveClient,
  requireWritePermission,
} = require('../middleware/roles.middleware');
const productsService = require('../services/products.service');

const router = express.Router();

router.use(requireAuth, requireRoles(['admin', 'superadmin']), requireEffectiveClient);

function sendError(res, error, logLabel, fallback) {
  if (error.status) return res.status(error.status).json({ message: error.message });
  console.error(logLabel, error);
  return res.status(500).json({ message: fallback });
}

router.get('/', async (req, res) => {
  try {
    const rows = await productsService.listProducts({
      clientId: req.user.clientId,
      q: req.query.q,
      status: req.query.status,
      missingCabys: req.query.missing_cabys === '1',
    });
    return res.json(rows);
  } catch (error) {
    return sendError(res, error, 'GET /products', 'No se pudieron cargar los productos.');
  }
});

router.get('/next-code', async (req, res) => {
  try {
    const code = await productsService.nextCode(req.user.clientId);
    return res.json({ code });
  } catch (error) {
    return sendError(res, error, 'GET /products/next-code', 'No se pudo calcular el código.');
  }
});

router.post('/', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    const row = await productsService.createProduct({
      clientId: req.user.clientId,
      body: req.body || {},
    });
    return res.status(201).json(row);
  } catch (error) {
    return sendError(res, error, 'POST /products', 'No se pudo guardar el producto.');
  }
});

router.patch('/:id', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    const row = await productsService.updateProduct({
      clientId: req.user.clientId,
      id: req.params.id,
      body: req.body || {},
    });
    if (!row) return res.status(404).json({ message: 'El producto no existe.' });
    return res.json(row);
  } catch (error) {
    return sendError(res, error, 'PATCH /products/:id', 'No se pudo guardar el producto.');
  }
});

module.exports = router;
