'use strict';

const express = require('express');
const { requireAuth } = require('../middleware/auth.middleware');
const { requireCsrf } = require('../middleware/csrf.middleware');
const { requireRoles, requireEffectiveClient, requireWritePermission } = require('../middleware/roles.middleware');
const attendance = require('../services/attendance-imports.service');
const workersService = require('../services/workers.service');

const router = express.Router();

router.use(requireAuth, requireRoles(['admin', 'superadmin']), requireEffectiveClient);

function sendError(res, error, fallback) {
  if (error.status) return res.status(error.status).json({ message: error.message });
  console.error(fallback, error);
  return res.status(500).json({ message: fallback });
}

router.get('/meta', async (req, res) => {
  try {
    const data = await attendance.getMeta({ clientId: req.user.clientId });
    return res.json(data);
  } catch (error) {
    return sendError(res, error, 'No se pudo cargar el calendario de jornadas.');
  }
});

router.get('/summary', async (req, res) => {
  try {
    const data = await attendance.summarizePeriod({
      clientId: req.user.clientId,
      fromDate: req.query.from_date,
      toDate: req.query.to_date,
      workerId: req.query.worker_id,
    });
    return res.json(data);
  } catch (error) {
    return sendError(res, error, 'No se pudo armar el consolidado de jornadas.');
  }
});

router.get('/', async (req, res) => {
  try {
    const rows = await attendance.listImports({ clientId: req.user.clientId });
    return res.json(rows);
  } catch (error) {
    return sendError(res, error, 'No se pudieron cargar las jornadas del reloj.');
  }
});

router.get('/hour-lines', async (req, res) => {
  try {
    const rows = await attendance.suggestedHourLines({
      clientId: req.user.clientId,
      workerId: req.query.worker_id,
      fromDate: req.query.from_date,
      toDate: req.query.to_date,
    });
    return res.json(rows);
  } catch (error) {
    return sendError(res, error, 'No se pudieron cargar las horas del reloj.');
  }
});

router.get('/:id', async (req, res) => {
  try {
    const row = await attendance.getImport({ clientId: req.user.clientId, importId: req.params.id });
    return res.json(row);
  } catch (error) {
    return sendError(res, error, 'No se pudo cargar el informe del reloj.');
  }
});

router.post('/', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    const row = await attendance.importXml({
      clientId: req.user.clientId,
      userId: req.user.id,
      fileName: req.body?.file_name,
      xmlText: req.body?.xml,
    });
    return res.status(201).json(row);
  } catch (error) {
    return sendError(res, error, 'No se pudo cargar el XML del reloj.');
  }
});

router.patch('/:id/people/:deviceUserId', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    const row = await attendance.mapPerson({
      clientId: req.user.clientId,
      importId: req.params.id,
      deviceUserId: req.params.deviceUserId,
      workerId: req.body?.worker_id,
      hourlyRate: req.body?.hourly_rate,
    });
    return res.json(row);
  } catch (error) {
    return sendError(res, error, 'No se pudo unir el ID del reloj.');
  }
});

router.post('/:id/workers', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    const deviceUserId = String(req.body?.device_user_id || '').trim();
    if (!deviceUserId) {
      return res.status(400).json({ message: 'Indique el ID del reloj.' });
    }
    const worker = await workersService.createWorker({
      clientId: req.user.clientId,
      userId: req.user.id,
      clientRequestId: req.body?.client_request_id ?? req.body?.clientRequestId,
      workerType: req.body?.worker_type,
      firstName: req.body?.first_name,
      lastName1: req.body?.last_name_1,
      lastName2: req.body?.last_name_2,
      idType: req.body?.id_type,
      idNumber: req.body?.id_number,
      payRate: req.body?.pay_rate,
      salaryValidFrom: req.body?.salary_valid_from,
      positionIds: req.body?.position_ids,
      clockUserId: deviceUserId,
    });
    const row = await attendance.mapPerson({
      clientId: req.user.clientId,
      importId: req.params.id,
      deviceUserId,
      workerId: worker.id,
      hourlyRate: req.body?.hourly_rate,
    });
    return res.status(201).json(row);
  } catch (error) {
    if (error.code === '23505') {
      return res.status(409).json({ message: 'Ya existe un trabajador con esa identificación o con ese ID del reloj.' });
    }
    return sendError(res, error, 'No se pudo crear el trabajador.');
  }
});

router.post('/:id/punches', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    const row = await attendance.addManualPunch({
      clientId: req.user.clientId,
      userId: req.user.id,
      importId: req.params.id,
      deviceUserId: req.body?.device_user_id,
      workDate: req.body?.work_date,
      time: req.body?.time,
      punchStatus: req.body?.punch_status,
    });
    return res.json(row);
  } catch (error) {
    return sendError(res, error, 'No se pudo registrar la marca manual.');
  }
});

router.post('/:id/punches/:punchId/ignore', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    const row = await attendance.ignorePunch({
      clientId: req.user.clientId,
      importId: req.params.id,
      punchId: req.params.punchId,
      reason: req.body?.reason,
    });
    return res.json(row);
  } catch (error) {
    return sendError(res, error, 'No se pudo descartar la marca.');
  }
});

router.post('/:id/days/:dayId/resolve', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    const row = await attendance.resolveDay({
      clientId: req.user.clientId,
      importId: req.params.id,
      dayId: req.params.dayId,
      resolution: req.body?.resolution,
    });
    return res.json(row);
  } catch (error) {
    return sendError(res, error, 'No se pudo confirmar el día.');
  }
});

router.post('/:id/close', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    const row = await attendance.closeImport({
      clientId: req.user.clientId,
      userId: req.user.id,
      importId: req.params.id,
    });
    return res.json(row);
  } catch (error) {
    return sendError(res, error, 'No se pudo cerrar el informe.');
  }
});

module.exports = router;
