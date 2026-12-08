/**
 * Envío de correos vía Resend (https://resend.com/docs/api-reference/emails/send-email).
 * Requiere RESEND_API_KEY y MAIL_FROM (dominio verificado en Resend).
 */

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const RESEND_API = 'https://api.resend.com/emails';

/** CID para logo incrustado (adjunto inline); debe coincidir con `content_id` en el JSON de Resend. */
const EMAIL_LOGO_CID = 'wardi-email-logo';
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const PNG_CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c >>> 0;
  }
  return table;
})();

function pngCrc(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) crc = PNG_CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function paeth(left, up, upLeft) {
  const estimate = left + up - upLeft;
  const dl = Math.abs(estimate - left);
  const du = Math.abs(estimate - up);
  const dul = Math.abs(estimate - upLeft);
  if (dl <= du && dl <= dul) return left;
  if (du <= dul) return up;
  return upLeft;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(pngCrc(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([length, typeBuf, data, crc]);
}

function decodePng(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 8 || !buf.subarray(0, 8).equals(PNG_SIGNATURE)) return null;
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idat = [];
  while (offset + 12 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.toString('ascii', offset + 4, offset + 8);
    const start = offset + 8;
    const end = start + length;
    if (end + 4 > buf.length) return null;
    if (type === 'IHDR') {
      width = buf.readUInt32BE(start);
      height = buf.readUInt32BE(start + 4);
      bitDepth = buf[start + 8];
      colorType = buf[start + 9];
      interlace = buf[start + 12];
    } else if (type === 'IDAT') {
      idat.push(buf.subarray(start, end));
    } else if (type === 'IEND') {
      break;
    }
    offset = end + 4;
  }
  if (bitDepth !== 8 || colorType !== 6 || interlace !== 0 || width < 1 || height < 1 || !idat.length) return null;
  const inflated = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * 4;
  if (inflated.length < height * (stride + 1)) return null;
  const rgba = Buffer.alloc(height * stride);
  let index = 0;
  for (let y = 0; y < height; y += 1) {
    const filter = inflated[index];
    index += 1;
    const row = y * stride;
    for (let x = 0; x < stride; x += 1) {
      const raw = inflated[index];
      index += 1;
      const left = x >= 4 ? rgba[row + x - 4] : 0;
      const up = y > 0 ? rgba[row - stride + x] : 0;
      const upLeft = y > 0 && x >= 4 ? rgba[row - stride + x - 4] : 0;
      let value = raw;
      if (filter === 1) value = raw + left;
      else if (filter === 2) value = raw + up;
      else if (filter === 3) value = raw + ((left + up) >> 1);
      else if (filter === 4) value = raw + paeth(left, up, upLeft);
      else if (filter !== 0) return null;
      rgba[row + x] = value & 255;
    }
  }
  return { width, height, rgba };
}

function encodePng(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    PNG_SIGNATURE,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function trimEmailLogo(buf) {
  const decoded = decodePng(buf);
  if (!decoded) return null;
  const { width, height, rgba } = decoded;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      if (rgba[i + 3] < 12) continue;
      if (rgba[i] > 245 && rgba[i + 1] > 245 && rgba[i + 2] > 245) continue;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < minX || maxY < minY) return null;
  const contentW = maxX - minX + 1;
  const contentH = maxY - minY + 1;
  const pad = 16;
  const left = Math.max(0, minX - pad);
  const top = Math.max(0, minY - pad);
  const right = Math.min(width - 1, maxX + pad);
  const bottom = Math.min(height - 1, maxY + pad);
  const cropW = right - left + 1;
  const cropH = bottom - top + 1;
  const mark = Math.max(96, Math.round((280 * contentW) / width));
  const displayWidth = Math.max(mark, Math.round((mark * cropW) / contentW));
  if (cropW > width - 8 && cropH > height - 8) return { png: buf, displayWidth: 280 };
  const cropped = Buffer.alloc(cropW * cropH * 4);
  for (let y = 0; y < cropH; y += 1) {
    const from = ((top + y) * width + left) * 4;
    rgba.copy(cropped, y * cropW * 4, from, from + cropW * 4);
  }
  return { png: encodePng(cropW, cropH, cropped), displayWidth };
}

/**
 * Logo del correo como adjunto inline (no depende de URL pública ni de FRONTEND_URL alcanzable desde Gmail).
 * @returns {{ logoBlockHtml: string, attachments: Array<{ filename: string, content: string, content_type: string, content_id: string }> }}
 */
function getEmailLogoHeaderHtmlAndAttachments() {
  const envPath = process.env.EMAIL_LOGO_PATH && String(process.env.EMAIL_LOGO_PATH).trim();
  const candidates = [
    envPath,
    path.join(__dirname, '../../../pwa/public/images/FONDO BLANCO 1.png'),
    path.join(__dirname, '../../../pwa/public/images/logo.png'),
    path.join(__dirname, '../../../pwa/public/images/logo.jpg'),
    path.join(__dirname, '../assets/email-logo.png'),
    path.join(__dirname, '../assets/email-logo.jpg'),
  ].filter(Boolean);

  for (const filePath of candidates) {
    try {
      if (!fs.existsSync(filePath)) continue;
      const buf = fs.readFileSync(filePath);
      const ext = path.extname(filePath).toLowerCase();
      const contentType =
        ext === '.png'
          ? 'image/png'
          : ext === '.jpg' || ext === '.jpeg'
            ? 'image/jpeg'
            : 'image/jpeg';
      const trimmed = ext === '.png' ? trimEmailLogo(buf) : null;
      const content = trimmed ? trimmed.png : buf;
      const displayWidth = trimmed ? trimmed.displayWidth : 280;
      const filename = `logo${ext || '.jpg'}`;
      return {
        logoBlockHtml: `<img src="cid:${EMAIL_LOGO_CID}" alt="Asociación de Fruticultores de Llano Bonito de León Cortés" width="${displayWidth}" style="display:block;margin:0 auto 12px;width:${displayWidth}px;max-width:100%;height:auto;border:0;"/>`,
        attachments: [
          {
            filename,
            content: content.toString('base64'),
            content_type: contentType,
            content_id: EMAIL_LOGO_CID,
          },
        ],
      };
    } catch {
      continue;
    }
  }

  return {
    logoBlockHtml:
      '<div style="font-size:22px;font-weight:700;color:#65a30c;margin:0 auto 24px;text-align:center;">Asociación de Fruticultores de Llano Bonito de León Cortés</div>',
    attachments: [],
  };
}

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function requireResend() {
  const key = process.env.RESEND_API_KEY && String(process.env.RESEND_API_KEY).trim();
  if (!key) {
    const err = new Error(
      'No está configurado RESEND_API_KEY en el servidor; no se puede enviar correo.'
    );
    err.status = 500;
    throw err;
  }
  const from = process.env.MAIL_FROM && String(process.env.MAIL_FROM).trim();
  if (!from) {
    const err = new Error(
      'No está configurado MAIL_FROM en el servidor (remitente verificado en Resend).'
    );
    err.status = 500;
    throw err;
  }
  return { key, from };
}

async function postResendEmail({ key, from, to, subject, html, attachments }) {
  const res = await fetch(RESEND_API, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from,
      to: [to],
      subject,
      html,
      ...(attachments?.length ? { attachments } : {}),
    }),
  });

  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }

  if (!res.ok) {
    const detail = data?.message || data?.error || text || res.statusText;
    const err = new Error(`Resend no pudo enviar el correo: ${detail}`);
    err.status = 502;
    throw err;
  }
  return data;
}

/**
 * @param {{ to: string, resetLink: string, firstName?: string }} opts
 */
async function sendPasswordResetEmail({ to, resetLink, firstName }) {
  const { key, from } = requireResend();
  const { logoBlockHtml, attachments } = getEmailLogoHeaderHtmlAndAttachments();
  const name = firstName ? escapeHtml(String(firstName).trim()) : '';
  const greeting = name ? `Hola ${name},` : 'Hola,';

  const html = `
<!DOCTYPE html>
<html lang="es">
<head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/></head>
<body style="margin:0;padding:0;background-color:#f4f4f0;font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f4f4f0;padding:28px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:14px;border:1px solid #e7e5e4;box-shadow:0 2px 8px rgba(0,0,0,0.06);">
          <tr>
            <td style="padding:32px 28px 28px;text-align:center;">
              ${logoBlockHtml}
              <h1 style="margin:0 0 22px;font-size:22px;line-height:1.25;color:#14532d;font-weight:700;">Recuperación de contraseña</h1>
              <p style="margin:0 0 14px;font-size:15px;line-height:1.55;color:#44403c;text-align:left;">${greeting}</p>
              <p style="margin:0 0 24px;font-size:15px;line-height:1.55;color:#44403c;text-align:left;">
                Recibimos una solicitud para restablecer la contraseña de tu cuenta en la <strong style="color:#365314;">Asociación de Fruticultores de Llano Bonito de León Cortés</strong>.
              </p>
              <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 auto 24px;">
                <tr>
                  <td align="center" style="border-radius:10px;background:#65a30c;">
                    <a href="${escapeHtml(resetLink)}" target="_blank" rel="noopener noreferrer"
                       style="display:inline-block;padding:14px 32px;font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:10px;">
                      Reestablecer contraseña
                    </a>
                  </td>
                </tr>
              </table>
              <p style="margin:0 0 8px;font-size:14px;line-height:1.5;color:#57534e;text-align:left;">
                Este enlace vence en <strong style="color:#14532d;">2 horas</strong>. Si no solicitaste el cambio, puedes ignorar este mensaje.
              </p>
              <p style="margin:16px 0 0;font-size:12px;line-height:1.45;color:#78716c;text-align:left;">
                Si el botón no funciona en tu cliente de correo, copia y pega esta dirección en el navegador:<br/>
                <span style="word-break:break-all;color:#57534e;">${escapeHtml(resetLink)}</span>
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>
`.trim();

  return postResendEmail({
    key,
    from,
    to,
    subject: 'Recuperación de contraseña — Asociación de Fruticultores de Llano Bonito de León Cortés',
    html,
    attachments,
  });
}

/**
 * @param {{ to: string, loginUrl: string, passwordPlain: string, clientName: string, firstName?: string }} opts
 */
async function sendWelcomeAdminEmail({ to, loginUrl, passwordPlain, clientName, firstName }) {
  const { key, from } = requireResend();
  const { logoBlockHtml, attachments } = getEmailLogoHeaderHtmlAndAttachments();
  const name = firstName ? escapeHtml(String(firstName).trim()) : '';
  const greeting = name ? `Hola ${name},` : 'Hola,';
  const orgName = escapeHtml(String(clientName || '').trim());
  const email = escapeHtml(String(to || '').trim());
  const password = escapeHtml(String(passwordPlain || ''));
  const login = escapeHtml(String(loginUrl || '').trim());

  const html = `
<!DOCTYPE html>
<html lang="es">
<head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/></head>
<body style="margin:0;padding:0;background-color:#f4f4f0;font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f4f4f0;padding:28px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:14px;border:1px solid #e7e5e4;box-shadow:0 2px 8px rgba(0,0,0,0.06);">
          <tr>
            <td style="padding:32px 28px 28px;text-align:center;">
              ${logoBlockHtml}
              <h1 style="margin:0 0 22px;font-size:22px;line-height:1.25;color:#14532d;font-weight:700;">Bienvenida a la Asociación de Fruticultores de Llano Bonito de León Cortés</h1>
              <p style="margin:0 0 14px;font-size:15px;line-height:1.55;color:#44403c;text-align:left;">${greeting}</p>
              <p style="margin:0 0 20px;font-size:15px;line-height:1.55;color:#44403c;text-align:left;">
                Se creó tu cuenta de administrador para la organización <strong style="color:#365314;">${orgName}</strong> en la <strong style="color:#365314;">Asociación de Fruticultores de Llano Bonito de León Cortés</strong>.
                Usa las credenciales siguientes para iniciar sesión:
              </p>
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 24px;background:#f7fee7;border:1px solid #d9f99d;border-radius:10px;">
                <tr>
                  <td style="padding:16px 18px;text-align:left;">
                    <p style="margin:0 0 10px;font-size:14px;line-height:1.5;color:#365314;"><strong>Organización:</strong> ${orgName}</p>
                    <p style="margin:0 0 10px;font-size:14px;line-height:1.5;color:#365314;"><strong>Correo:</strong> ${email}</p>
                    <p style="margin:0;font-size:14px;line-height:1.5;color:#365314;"><strong>Contraseña temporal:</strong> <span style="font-family:Consolas,Monaco,monospace;">${password}</span></p>
                  </td>
                </tr>
              </table>
              <p style="margin:0 0 24px;font-size:14px;line-height:1.55;color:#57534e;text-align:left;">
                Por seguridad, <strong style="color:#14532d;">recomendamos cambiar esta contraseña</strong> después del primer inicio de sesión, desde el menú de tu perfil.
              </p>
              <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 auto 24px;">
                <tr>
                  <td align="center" style="border-radius:10px;background:#65a30c;">
                    <a href="${login}" target="_blank" rel="noopener noreferrer"
                       style="display:inline-block;padding:14px 32px;font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:10px;">
                      Iniciar sesión
                    </a>
                  </td>
                </tr>
              </table>
              <p style="margin:0 0 8px;font-size:14px;line-height:1.5;color:#57534e;text-align:left;">
                Si no esperabas este correo, contacta al equipo de soporte de la Asociación de Fruticultores de Llano Bonito de León Cortés.
              </p>
              <p style="margin:16px 0 0;font-size:12px;line-height:1.45;color:#78716c;text-align:left;">
                Si el botón no funciona en tu cliente de correo, copia y pega esta dirección en el navegador:<br/>
                <span style="word-break:break-all;color:#57534e;">${login}</span>
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>
`.trim();

  return postResendEmail({
    key,
    from,
    to,
    subject: 'Bienvenida a la Asociación de Fruticultores de Llano Bonito de León Cortés — credenciales de acceso',
    html,
    attachments,
  });
}

async function sendElectronicInvoiceEmail({ to, documentLabel, clave, consecutive, total, xml }) {
  const { key, from } = requireResend();
  const html = `
    <p>Adjuntamos el comprobante electrónico ${documentLabel}.</p>
    <p>Clave: ${clave}<br>Consecutivo: ${consecutive}<br>Total: ${total}</p>
    <p>Este envío sale del ambiente de pruebas STAG mientras la Asociación no autorice producción.</p>
  `;
  return postResendEmail({
    key,
    from,
    to,
    subject: `${documentLabel} ${consecutive}`,
    html,
    attachments: xml
      ? [{ filename: `${clave}.xml`, content: Buffer.from(xml, 'utf8').toString('base64') }]
      : [],
  });
}

module.exports = {
  sendPasswordResetEmail,
  sendWelcomeAdminEmail,
  sendElectronicInvoiceEmail,
};
