const express = require('express');
const { requireAuth } = require('../middleware/auth.middleware');
const { requireCsrf } = require('../middleware/csrf.middleware');
const { requireRoles, requireEffectiveClient, requireWritePermission, blockPlantCatalogChanges, hidePlantPrices, hidePlantPersonalData } = require('../middleware/roles.middleware');
const workersService = require('../services/workers.service');
const fixedPayroll = require('../services/fixed-payroll.service');

const router = express.Router();

router.use(requireAuth, requireRoles(['admin', 'superadmin', 'planta']), requireEffectiveClient, blockPlantCatalogChanges, hidePlantPrices(), hidePlantPersonalData);

router.get('/', async (req, res) => {
  try {
    const rows = await workersService.listWorkers({
      clientId: req.user.clientId,
      active: req.query.active,
      type: req.query.type,
      search: req.query.search,
      limit: req.query.limit,
      offset: req.query.offset,
    });
    return res.json(rows);
  } catch (e) {
    if (e.status) return res.status(e.status).json({ message: e.message });
    console.error('GET /workers', e);
    return res.status(500).json({ message: 'No se pudieron cargar los trabajadores.' });
  }
});

router.get('/:id', async (req, res) => {
  try {
    const row = await workersService.getWorkerById({
      workerId: req.params.id,
      clientId: req.user.clientId,
    });
    if (!row) {
      return res.status(404).json({ message: 'Trabajador no encontrado.' });
    }
    return res.json(row);
  } catch (e) {
    console.error('GET /workers/:id', e);
    return res.status(500).json({ message: 'No se pudo cargar el trabajador.' });
  }
});

router.post('/', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    const row = await workersService.createWorker({
      clientId: req.user.clientId,
      userId: req.user.id,
      clientRequestId: req.body?.client_request_id ?? req.body?.clientRequestId,
      workerType: req.body?.worker_type,
      firstName: req.body?.first_name,
      lastName1: req.body?.last_name_1,
      lastName2: req.body?.last_name_2,
      idType: req.body?.id_type,
      idNumber: req.body?.id_number,
      phone: req.body?.phone,
      notes: req.body?.notes,
      birthDate: req.body?.birth_date,
      email: req.body?.email,
      provinceId: req.body?.province_id,
      cantonId: req.body?.canton_id,
      districtId: req.body?.district_id,
      address: req.body?.address,
      payBasis: req.body?.pay_basis,
      payRate: req.body?.pay_rate,
      hiredOn: req.body?.hired_on,
      salaryValidFrom: req.body?.salary_valid_from,
      positionIds: req.body?.position_ids,
      clockUserId: req.body?.clock_user_id,
    });
    return res.status(201).json(row);
  } catch (e) {
    if (e.status) return res.status(e.status).json({ message: e.message });
    if (e.code === '23505' && e.constraint !== 'client_write_receipts_request_unique') {
      return res.status(409).json({
        message: 'Ya existe un trabajador con esa identificación o con ese ID del reloj.',
      });
    }
    console.error('POST /workers', e);
    return res.status(500).json({ message: 'No se pudo crear el trabajador.' });
  }
});

router.patch('/:id', requireAuth, requireCsrf, requireWritePermission, async (req, res) => {
  const body = req.body || {};
  const has = (key) => Object.prototype.hasOwnProperty.call(body, key);
  try {
    const row = await workersService.updateWorker({
      clientId: req.user.clientId,
      workerId: req.params.id,
      userId: req.user.id,
      workerType: has('worker_type') ? body.worker_type : undefined,
      firstName: has('first_name') ? body.first_name : undefined,
      lastName1: has('last_name_1') ? body.last_name_1 : undefined,
      lastName2: has('last_name_2') ? body.last_name_2 : undefined,
      idType: has('id_type') ? body.id_type : undefined,
      idNumber: has('id_number') ? body.id_number : undefined,
      phone: has('phone') ? body.phone : undefined,
      notes: has('notes') ? body.notes : undefined,
      birthDate: has('birth_date') ? body.birth_date : undefined,
      email: has('email') ? body.email : undefined,
      provinceId: has('province_id') ? body.province_id : undefined,
      cantonId: has('canton_id') ? body.canton_id : undefined,
      districtId: has('district_id') ? body.district_id : undefined,
      address: has('address') ? body.address : undefined,
      payBasis: has('pay_basis') ? body.pay_basis : undefined,
      payRate: has('pay_rate') ? body.pay_rate : undefined,
      hiredOn: has('hired_on') ? body.hired_on : undefined,
      salaryValidFrom: has('salary_valid_from') ? body.salary_valid_from : undefined,
      positionIds: has('position_ids') ? body.position_ids : undefined,
      clockUserId: has('clock_user_id') ? body.clock_user_id : undefined,
      payProvided: has('pay_basis') || has('pay_rate'),
      geoProvided: has('province_id') || has('canton_id') || has('district_id'),
    });
    if (!row) {
      return res.status(404).json({ message: 'Trabajador no encontrado.' });
    }
    return res.json(row);
  } catch (e) {
    if (e.status) return res.status(e.status).json({ message: e.message });
    if (e.code === '23505') {
      return res.status(409).json({
        message: 'Ya existe un trabajador con esa identificación o con ese ID del reloj.',
      });
    }
    console.error('PATCH /workers/:id', e);
    return res.status(500).json({ message: 'No se pudo actualizar el trabajador.' });
  }
});

router.get('/:id/vacation', async (req, res) => {
  try {
    const asOf = String(req.query.as_of || new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Costa_Rica' }).format(new Date())).slice(0, 10);
    const row = await fixedPayroll.readVacationForClient({
      clientId: req.user.clientId,
      workerId: req.params.id,
      asOf,
    });
    return res.json(row);
  } catch (e) {
    if (e.status) return res.status(e.status).json({ message: e.message });
    console.error('GET /workers/:id/vacation', e);
    return res.status(500).json({ message: 'No se pudieron calcular las vacaciones.' });
  }
});

router.post('/:id/vacation-days', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    const row = await fixedPayroll.recordVacationForClient({
      clientId: req.user.clientId,
      userId: req.user.id,
      workerId: req.params.id,
      takenOn: req.body?.taken_on,
      days: req.body?.days,
      notes: req.body?.notes,
    });
    return res.status(201).json(row);
  } catch (e) {
    if (e.status) return res.status(e.status).json({ message: e.message });
    console.error('POST /workers/:id/vacation-days', e);
    return res.status(500).json({ message: 'No se pudieron registrar las vacaciones.' });
  }
});

router.patch('/:id/active', requireCsrf, requireWritePermission, async (req, res) => {
  const hasIsActive = Object.prototype.hasOwnProperty.call(req.body || {}, 'is_active');
  if (!hasIsActive || typeof req.body.is_active !== 'boolean') {
    return res.status(400).json({ message: 'is_active debe ser booleano.' });
  }

  try {
    const row = await workersService.setWorkerActive({
      workerId: req.params.id,
      clientId: req.user.clientId,
      userId: req.user.id,
      isActive: req.body.is_active,
    });
    if (!row) {
      return res.status(404).json({ message: 'Trabajador no encontrado.' });
    }
    return res.json(row);
  } catch (e) {
    if (e.status) return res.status(e.status).json({ message: e.message });
    console.error('PATCH /workers/:id/active', e);
    return res.status(500).json({ message: 'No se pudo actualizar el estado del trabajador.' });
  }
});

module.exports = router;

