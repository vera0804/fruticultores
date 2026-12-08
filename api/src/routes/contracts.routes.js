const express = require('express');
const { requireAuth, clientIp } = require('../middleware/auth.middleware');
const { requireCsrf } = require('../middleware/csrf.middleware');
const { requireRoles } = require('../middleware/roles.middleware');
const { bindTenantRlsContext } = require('../middleware/tenant-rls.middleware');
const appContractService = require('../services/appContract.service');

const router = express.Router();

function requireAdminTenantContext(req, res, next) {
  const role = String(req.user?.role || '').trim().toLowerCase();
  if (role !== 'admin' && role !== 'administrador') {
    return res.status(403).json({
      message: 'Solo un administrador de la organización puede gestionar los términos.',
    });
  }
  const cid = req.user?.clientId;
  if (cid == null || !String(cid).trim()) {
    return res.status(400).json({
      message: 'Organización no disponible en esta sesión.',
      code: 'TENANT_REQUIRED',
    });
  }
  return bindTenantRlsContext(req, res, next);
}

router.use(requireAuth, requireRoles(['admin', 'administrador']), requireAdminTenantContext);

router.get('/status', async (req, res, next) => {
  try {
    const fields = await appContractService.contractFieldsForProfile({
      role: req.user.role,
      clientId: req.user.clientId,
    });
    return res.json(fields);
  } catch (e) {
    return next(e);
  }
});

router.post('/accept', requireCsrf, async (req, res, next) => {
  try {
    const fields = await appContractService.acceptContract({
      clientId: req.user.clientId,
      userId: req.user.id,
      version: req.body?.version,
      ip: clientIp(req),
      userAgent: req.headers['user-agent'] || null,
    });
    return res.json(fields);
  } catch (e) {
    return next(e);
  }
});

module.exports = router;
