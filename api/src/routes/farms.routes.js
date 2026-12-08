const express = require('express');
const { requireAuth } = require('../middleware/auth.middleware');
const { requireCsrf } = require('../middleware/csrf.middleware');
const { requireRoles, requireEffectiveClient, requireWritePermission } = require('../middleware/roles.middleware');
const farmsService = require('../services/farms.service');

const router = express.Router();

router.use(requireAuth, requireRoles(['admin', 'superadmin']), requireEffectiveClient);

function mapFarmBody(body) {
  return {
    name: body?.name,
    provinceId: body?.province_id,
    cantonId: body?.canton_id,
    districtId: body?.district_id,
    community: body?.community,
    areaHa: body?.area_ha,
    areaMz: body?.area_mz,
    laborAllocationMode: body?.labor_allocation_mode,
    ownerName: body?.owner_name,
    ownerIdNumber: body?.owner_id_number,
    legalName: body?.legal_name,
    legalIdNumber: body?.legal_id_number,
    phone: body?.phone,
    email: body?.email,
    feEmail: body?.fe_email,
    address: body?.address,
    memberCount: body?.member_count,
    recalculateFromLots: body?.recalculate_from_lots === true,
  };
}

router.get('/', async (req, res) => {
  const includeInactive = String(req.query.includeInactive || '').toLowerCase() === 'true';
  try {
    const rows = await farmsService.listFarms({
      clientId: req.user.clientId,
      includeInactive,
    });
    return res.json(rows);
  } catch (e) {
    console.error('GET /farms', e);
    return res.status(500).json({ message: 'No se pudo cargar la empresa.' });
  }
});

router.get('/empresa', async (req, res) => {
  try {
    const empresa = await farmsService.getEmpresa({
      clientId: req.user.clientId,
      userId: req.user.id,
    });
    return res.json(empresa);
  } catch (e) {
    if (e.status) {
      return res.status(e.status).json({ message: e.message });
    }
    console.error('GET /farms/empresa', e);
    return res.status(500).json({ message: 'No se pudo cargar la empresa.' });
  }
});

router.post('/', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    const farm = await farmsService.createFarm({
      clientId: req.user.clientId,
      userId: req.user.id,
      ...mapFarmBody(req.body),
    });
    return res.status(201).json(farm);
  } catch (e) {
    if (e.status) {
      return res.status(e.status).json({ message: e.message });
    }
    console.error('POST /farms', e);
    return res.status(500).json({ message: 'No se pudo crear la empresa.' });
  }
});

router.post('/empresa/recalculate-area', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    const empresa = await farmsService.getEmpresa({
      clientId: req.user.clientId,
      userId: req.user.id,
    });
    const farm = await farmsService.recalculateEmpresaArea({
      farmId: empresa.id,
      clientId: req.user.clientId,
      userId: req.user.id,
    });
    if (!farm) {
      return res.status(404).json({ message: 'Empresa no encontrada.' });
    }
    return res.json(farm);
  } catch (e) {
    if (e.status) {
      return res.status(e.status).json({ message: e.message });
    }
    console.error('POST /farms/empresa/recalculate-area', e);
    return res.status(500).json({ message: 'No se pudo recalcular el área de la empresa.' });
  }
});

router.patch('/:farmId', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    const farm = await farmsService.updateFarm({
      farmId: req.params.farmId,
      clientId: req.user.clientId,
      userId: req.user.id,
      ...mapFarmBody(req.body),
    });
    if (!farm) {
      return res.status(404).json({ message: 'Empresa no encontrada.' });
    }
    return res.json(farm);
  } catch (e) {
    if (e.status) {
      return res.status(e.status).json({ message: e.message });
    }
    console.error('PATCH /farms/:farmId', e);
    return res.status(500).json({ message: 'No se pudo actualizar la empresa.' });
  }
});

router.post(
  '/:farmId/inactivate',
  requireCsrf,
  requireWritePermission,
  async (req, res) => {
    try {
      const farm = await farmsService.inactivateFarm({
        farmId: req.params.farmId,
        clientId: req.user.clientId,
      });
      if (!farm) {
        return res.status(404).json({ message: 'Empresa no encontrada o ya inactiva.' });
      }
      return res.json(farm);
    } catch (e) {
      if (e.status) {
        return res.status(e.status).json({ message: e.message });
      }
      console.error('POST /farms/:farmId/inactivate', e);
      return res.status(500).json({ message: 'No se pudo inactivar la empresa.' });
    }
  }
);

router.post('/:farmId/activate', requireCsrf, requireWritePermission, async (req, res) => {
  try {
    const farm = await farmsService.activateFarm({
      farmId: req.params.farmId,
      clientId: req.user.clientId,
      userId: req.user.id,
    });
    if (!farm) {
      return res.status(404).json({ message: 'Empresa no encontrada o ya activa.' });
    }
    return res.json(farm);
  } catch (e) {
    if (e.status) {
      return res.status(e.status).json({ message: e.message });
    }
    console.error('POST /farms/:farmId/activate', e);
    return res.status(500).json({ message: 'No se pudo activar la empresa.' });
  }
});

module.exports = router;
