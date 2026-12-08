const express = require('express');
const { requireAuth } = require('../middleware/auth.middleware');
const { requireCsrf } = require('../middleware/csrf.middleware');
const {
  requireRoles,
  requireEffectiveClient,
  requireWritePermission,
} = require('../middleware/roles.middleware');
const sales = require('../services/fruit-sales.service');

const router = express.Router();

router.use(requireAuth, requireRoles(['admin', 'superadmin']), requireEffectiveClient);

function sendError(res, error, fallback) {
  if (error.status) return res.status(error.status).json({ message: error.message });
  if (error.code === '23505') {
    const constraint = String(error.constraint || '');
    if (constraint === 'uq_fruit_sales_number') {
      return res.status(409).json({ message: 'No se pudo asignar el número de tiquete. Intente de nuevo.' });
    }
    if (constraint === 'uq_fruit_sales_open_pick') {
      return res.status(409).json({ message: 'Ese alistado ya tiene tiquete.' });
    }
    return res.status(409).json({ message: 'Ese dato ya existe.' });
  }
  console.error(fallback, error);
  return res.status(500).json({ message: fallback });
}

router.get('/', async (req, res) => {
  try {
    return res.json(await sales.listSales({
      clientId: req.user.clientId,
      limit: req.query.limit,
      offset: req.query.offset,
      search: req.query.search,
    }));
  } catch (error) {
    return sendError(res, error, 'No se pudieron cargar las ventas.');
  }
});

router.get('/ready-picks', async (req, res) => {
  try {
    return res.json(await sales.listReadyPicks({
      clientId: req.user.clientId,
      search: req.query.search,
    }));
  } catch (error) {
    return sendError(res, error, 'No se pudieron cargar los alistados.');
  }
});

router.get('/ready-picks/:id', async (req, res) => {
  try {
    return res.json(await sales.getReadyPick({
      clientId: req.user.clientId,
      pickId: req.params.id,
    }));
  } catch (error) {
    return sendError(res, error, 'No se pudo abrir el alistado.');
  }
});

router.get('/:id', async (req, res) => {
  try {
    const row = await sales.getSale({
      clientId: req.user.clientId,
      saleId: req.params.id,
    });
    if (!row) return res.status(404).json({ message: 'El tiquete no existe.' });
    return res.json(row);
  } catch (error) {
    return sendError(res, error, 'No se pudo abrir el tiquete.');
  }
});

router.post('/', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    const row = await sales.createSale({
      clientId: req.user.clientId,
      userId: req.user.id,
      body: req.body || {},
    });
    return res.status(201).json(row);
  } catch (error) {
    return sendError(res, error, 'No se pudo emitir el tiquete.');
  }
});

router.post('/:id/payment', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    return res.json(await sales.updateSalePayment({
      clientId: req.user.clientId,
      saleId: req.params.id,
      body: req.body || {},
    }));
  } catch (error) {
    return sendError(res, error, 'No se pudo guardar el cobro.');
  }
});

router.post('/:id/void', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    return res.json(await sales.voidSale({
      clientId: req.user.clientId,
      userId: req.user.id,
      saleId: req.params.id,
    }));
  } catch (error) {
    return sendError(res, error, 'No se pudo anular el tiquete.');
  }
});

router.post('/:id/return-all', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    return res.json(await sales.returnEntireSale({
      clientId: req.user.clientId,
      userId: req.user.id,
      saleId: req.params.id,
    }));
  } catch (error) {
    return sendError(res, error, 'No se pudo anular la venta con la devolución total.');
  }
});
router.post('/:id/return', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    return res.json(await sales.returnSale({
      clientId: req.user.clientId,
      userId: req.user.id,
      saleId: req.params.id,
      body: req.body || {},
    }));
  } catch (error) {
    return sendError(res, error, 'No se pudo registrar la devolución.');
  }
});

module.exports = router;
