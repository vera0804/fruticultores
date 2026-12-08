'use strict';

const { withTenantTransaction } = require('../db/tenantTxn');
const { httpError, normalizeIdentification } = require('../fe/consecutive');
const { activityCode } = require('../fe/xml');
const { ID_TYPES } = require('../fe/catalogs');
const { encryptText, decryptText } = require('../fe/secrets');
const { loadP12 } = require('../fe/sign');

const ID_SET = new Set(ID_TYPES.map((item) => item.code));

/** Cédula de Vera Valverde Navarro, proveedora de sistemas inscrita en el RUT. */
const DEFAULT_SYSTEM_PROVIDER_ID = '114990034';

function systemProviderDigits(value) {
  return String(value ?? '').replace(/\D/g, '').slice(0, 20);
}

function storedSystemProvider(previous) {
  const digits = systemProviderDigits(previous?.proveedor_sistemas);
  if (digits.length >= 9 && digits.length <= 12) return digits;
  return DEFAULT_SYSTEM_PROVIDER_ID;
}

function resolveSystemProvider(body, previous, canEditProvider) {
  if (!canEditProvider) return storedSystemProvider(previous);
  const digits = systemProviderDigits(body?.proveedor_sistemas ?? body?.proveedorSistemas);
  if (!digits) return DEFAULT_SYSTEM_PROVIDER_ID;
  if (digits.length < 9 || digits.length > 12) {
    throw httpError('La cédula del proveedor de sistemas debe tener entre 9 y 12 dígitos.', 400);
  }
  return digits;
}

function clean(value, max) {
  const text = String(value ?? '').trim();
  if (!text) return null;
  return text.slice(0, max);
}

function mapPublic(row) {
  if (!row) {
    return {
      configured: false,
      environment: 'stag',
      establishment_code: '001',
      terminal_code: '00001',
      contingency: false,
      email_on_accept: false,
      has_certificate: false,
      has_atv_password: false,
    };
  }
  return {
    configured: true,
    environment: 'stag',
    issuer_id_type: row.issuer_id_type,
    issuer_identification: row.issuer_identification,
    issuer_name: row.issuer_name,
    issuer_email: row.issuer_email,
    issuer_phone: row.issuer_phone,
    province_id: row.province_id,
    canton_id: row.canton_id,
    district_id: row.district_id,
    province_code: row.province_code,
    canton_code: row.canton_code,
    district_code: row.district_code,
    address: row.address,
    activity_code: row.activity_code,
    proveedor_sistemas: row.proveedor_sistemas,
    establishment_code: row.establishment_code,
    terminal_code: row.terminal_code,
    atv_username: row.atv_username,
    has_atv_password: Boolean(row.atv_password_enc),
    has_certificate: Boolean(row.p12_enc && row.pin_enc),
    cert_not_after: row.cert_not_after,
    contingency: row.contingency === true,
    email_on_accept: row.email_on_accept === true,
  };
}

const SELECT = `
  SELECT s.client_id, s.issuer_id_type, s.issuer_identification, s.issuer_name, s.issuer_email,
         s.issuer_phone, s.province_id, s.canton_id, s.district_id, s.address, s.activity_code,
         s.proveedor_sistemas, s.establishment_code, s.terminal_code, s.atv_username,
         s.atv_password_enc, s.p12_enc, s.pin_enc, s.cert_not_after, s.contingency, s.email_on_accept,
         p.official_code AS province_code, c.official_code AS canton_code, d.official_code AS district_code
  FROM fe_settings s
  LEFT JOIN provinces p ON p.id = s.province_id
  LEFT JOIN cantons c ON c.id = s.canton_id
  LEFT JOIN districts d ON d.id = s.district_id
  WHERE s.client_id = $1
`;

async function companyFeEmail(db, clientId) {
  const result = await db.query(
    `SELECT fe_email
     FROM farms
     WHERE client_id = $1
       AND is_active = true
     ORDER BY created_at ASC
     LIMIT 1`,
    [clientId]
  );
  const email = String(result.rows[0]?.fe_email || '').trim();
  return email || null;
}

function withCompanyEmail(settings, email) {
  if (!email) return settings;
  return { ...settings, issuer_email: email };
}

async function getSettings(clientId, options = {}) {
  return withTenantTransaction(clientId, async (db) => {
    const result = await db.query(SELECT, [clientId]);
    const email = await companyFeEmail(db, clientId);
    const mapped = withCompanyEmail(mapPublic(result.rows[0]), email);
    if (options.includeProvider) {
      mapped.proveedor_sistemas = storedSystemProvider(result.rows[0]);
    } else {
      delete mapped.proveedor_sistemas;
    }
    return mapped;
  });
}

async function saveSettings(clientId, body, options = {}) {
  const idType = clean(body.issuer_id_type ?? body.issuerIdType, 2);
  if (idType && !ID_SET.has(idType)) throw httpError('El tipo de identificación del emisor no es válido.', 400);
  const establishment = clean(body.establishment_code ?? body.establishmentCode, 3) || '001';
  const terminal = clean(body.terminal_code ?? body.terminalCode, 5) || '00001';
  if (!/^[0-9]{3}$/.test(establishment) || !/^[0-9]{5}$/.test(terminal)) {
    throw httpError('La sucursal debe tener 3 dígitos y la terminal 5.', 400);
  }
  const activity = clean(body.activity_code ?? body.activityCode, 6);
  if (activity && activityCode(activity).length !== 6) {
    throw httpError('La actividad económica debe tener 6 caracteres, por ejemplo 4620.0.', 400);
  }
  const email = clean(body.issuer_email ?? body.issuerEmail, 160);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw httpError('El correo del emisor no es válido.', 400);
  const provinceId = body.province_id ?? body.provinceId;
  const cantonId = body.canton_id ?? body.cantonId;
  const districtId = body.district_id ?? body.districtId;
  const p12Base64 = String(body.certificate_p12 ?? body.certificateP12 ?? '').trim();
  const pin = body.certificate_pin ?? body.certificatePin;
  const atvPassword = body.atv_password ?? body.atvPassword;

  return withTenantTransaction(clientId, async (db) => {
    const current = await db.query(SELECT, [clientId]);
    const previous = current.rows[0];
    let p12Enc = previous?.p12_enc || null;
    let pinEnc = previous?.pin_enc || null;
    let certNotAfter = previous?.cert_not_after || null;
    if (p12Base64 || pin) {
      if (!p12Base64 || pin == null || String(pin) === '') {
        throw httpError('Para cambiar el certificado envíe el archivo .p12 y el PIN juntos.', 400);
      }
      const p12 = Buffer.from(p12Base64.replace(/^data:.*;base64,/, ''), 'base64');
      const loaded = loadP12(p12, pin);
      p12Enc = encryptText(p12.toString('base64'));
      pinEnc = encryptText(String(pin));
      certNotAfter = loaded.notAfter;
    }
    let passwordEnc = previous?.atv_password_enc || null;
    if (atvPassword != null && String(atvPassword) !== '') passwordEnc = encryptText(String(atvPassword));

    const values = [
      clientId,
      idType,
      normalizeIdentification(body.issuer_identification ?? body.issuerIdentification) || null,
      clean(body.issuer_name ?? body.issuerName, 100),
      email,
      clean(body.issuer_phone ?? body.issuerPhone, 20),
      provinceId ? Number(provinceId) : null,
      cantonId ? Number(cantonId) : null,
      districtId ? Number(districtId) : null,
      clean(body.address, 250),
      activity ? activityCode(activity) : null,
      resolveSystemProvider(body, previous, options.canEditProvider === true),
      establishment,
      terminal,
      clean(body.atv_username ?? body.atvUsername, 80),
      passwordEnc,
      p12Enc,
      pinEnc,
      certNotAfter,
      body.contingency === true,
      body.email_on_accept === true || body.emailOnAccept === true,
    ];
    await db.query(
      `INSERT INTO fe_settings (
         client_id, issuer_id_type, issuer_identification, issuer_name, issuer_email, issuer_phone,
         province_id, canton_id, district_id, address, activity_code, proveedor_sistemas,
         establishment_code, terminal_code, atv_username, atv_password_enc, p12_enc, pin_enc,
         cert_not_after, contingency, email_on_accept
       ) VALUES (
         $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21
       )
       ON CONFLICT (client_id) DO UPDATE SET
         issuer_id_type = EXCLUDED.issuer_id_type,
         issuer_identification = EXCLUDED.issuer_identification,
         issuer_name = EXCLUDED.issuer_name,
         issuer_email = EXCLUDED.issuer_email,
         issuer_phone = EXCLUDED.issuer_phone,
         province_id = EXCLUDED.province_id,
         canton_id = EXCLUDED.canton_id,
         district_id = EXCLUDED.district_id,
         address = EXCLUDED.address,
         activity_code = EXCLUDED.activity_code,
         proveedor_sistemas = EXCLUDED.proveedor_sistemas,
         establishment_code = EXCLUDED.establishment_code,
         terminal_code = EXCLUDED.terminal_code,
         atv_username = EXCLUDED.atv_username,
         atv_password_enc = EXCLUDED.atv_password_enc,
         p12_enc = EXCLUDED.p12_enc,
         pin_enc = EXCLUDED.pin_enc,
         cert_not_after = EXCLUDED.cert_not_after,
         contingency = EXCLUDED.contingency,
         email_on_accept = EXCLUDED.email_on_accept,
         updated_at = now()`,
      values
    );
    await db.query(
      `UPDATE farms
       SET fe_email = $1, updated_at = now()
       WHERE client_id = $2
         AND is_active = true`,
      [email, clientId]
    );
    const saved = await db.query(SELECT, [clientId]);
    const mapped = withCompanyEmail(mapPublic(saved.rows[0]), email);
    if (!options.canEditProvider) delete mapped.proveedor_sistemas;
    return mapped;
  });
}

async function loadReady(db, clientId) {
  const result = await db.query(SELECT, [clientId]);
  const row = result.rows[0];
  if (!row) throw httpError('Configure la facturación electrónica antes de emitir.', 400);
  const companyEmail = await companyFeEmail(db, clientId);
  if (companyEmail) row.issuer_email = companyEmail;
  const missing = [];
  if (!row.issuer_id_type || !row.issuer_identification) missing.push('identificación');
  if (!row.issuer_name || row.issuer_name.length < 5) missing.push('nombre');
  if (!row.issuer_email) missing.push('correo');
  if (!row.province_code || !row.canton_code || !row.district_code || !row.address) missing.push('ubicación');
  if (!row.activity_code) missing.push('actividad económica');
  row.proveedor_sistemas = storedSystemProvider(row);
  if (!row.atv_username || !row.atv_password_enc) missing.push('usuario ATV');
  if (!row.p12_enc || !row.pin_enc) missing.push('certificado');
  if (missing.length) {
    throw httpError(`Falta completar la configuración de Hacienda: ${missing.join(', ')}.`, 400);
  }
  const pin = decryptText(row.pin_enc);
  const p12 = Buffer.from(decryptText(row.p12_enc), 'base64');
  loadP12(p12, pin);
  return {
    ...mapPublic(row),
    atvPassword: decryptText(row.atv_password_enc),
    p12,
    pin,
    situation: row.contingency ? '2' : '1',
  };
}

module.exports = {
  getSettings,
  saveSettings,
  loadReady,
  DEFAULT_SYSTEM_PROVIDER_ID,
};
