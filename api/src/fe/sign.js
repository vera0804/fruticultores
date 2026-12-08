'use strict';

const forge = require('node-forge');
const { Crypto } = require('@peculiar/webcrypto');
const { httpError } = require('./consecutive');

/**
 * Política XAdES-EPES. El Anexo 2 v4.4 pide la resolución 4.4, que todavía no está publicada
 * de forma inequívoca. STAG ha aceptado la política v4.3. Los tres valores se cambian con
 * FE_SIGNATURE_POLICY_URL, FE_SIGNATURE_POLICY_DIGEST y FE_SIGNATURE_POLICY_HASH.
 */
function signaturePolicy() {
  return {
    identifier: String(process.env.FE_SIGNATURE_POLICY_URL || '').trim()
      || 'https://www.hacienda.go.cr/ATV/ComprobanteElectronico/docs/esquemas/2016/v4.3/ResolucionComprobantesElectronicosDGT-R-48-2016_4.3.pdf',
    digestValue: String(process.env.FE_SIGNATURE_POLICY_DIGEST || '').trim() || 'Ohixl6upD6av8N7pEvDABhEL6hM=',
    hash: String(process.env.FE_SIGNATURE_POLICY_HASH || '').trim() || 'SHA-1',
  };
}

let xadesReady = null;

function loadP12(p12Buffer, pin) {
  try {
    const binary = Buffer.isBuffer(p12Buffer)
      ? p12Buffer.toString('binary')
      : Buffer.from(p12Buffer).toString('binary');
    const p12Asn1 = forge.asn1.fromDer(binary);
    const p12 = forge.pkcs12.pkcs12FromAsn1(p12Asn1, false, String(pin || ''));
    const keyBags = p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag]
      || p12.getBags({ bagType: forge.pki.oids.keyBag })[forge.pki.oids.keyBag];
    const certBags = p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag];
    if (!keyBags?.[0]?.key || !certBags?.[0]?.cert) {
      throw new Error('el archivo no trae llave privada');
    }
    const certificate = certBags[0].cert;
    const notAfter = certificate.validity?.notAfter ? new Date(certificate.validity.notAfter) : null;
    if (notAfter && notAfter.getTime() <= Date.now()) {
      throw httpError('El certificado .p12 está vencido. No se emite ni se consume un consecutivo.', 400);
    }
    const privateKey = keyBags[0].key;
    const privateKeyInfo = forge.pki.wrapRsaPrivateKey(forge.pki.privateKeyToAsn1(privateKey));
    return {
      pkcs8Der: Buffer.from(forge.asn1.toDer(privateKeyInfo).getBytes(), 'binary'),
      certificateDerB64: Buffer.from(
        forge.asn1.toDer(forge.pki.certificateToAsn1(certificate)).getBytes(),
        'binary'
      ).toString('base64'),
      notAfter,
    };
  } catch (error) {
    if (error.status) throw error;
    throw httpError(`No se pudo leer el certificado .p12. Revise el archivo y el PIN. (${error.message})`, 400);
  }
}

async function getXades() {
  if (xadesReady) return xadesReady;
  const [{ DOMParser, XMLSerializer, DOMImplementation }, xpath, xadesjs] = await Promise.all([
    import('@xmldom/xmldom'),
    import('xpath'),
    import('xadesjs'),
  ]);
  if (typeof xadesjs.setNodeDependencies === 'function') {
    xadesjs.setNodeDependencies({
      XMLSerializer,
      DOMParser,
      DOMImplementation,
      xpath: xpath.default || xpath,
    });
  }
  const cryptoEngine = new Crypto();
  xadesjs.Application.setEngine('NodeJS', cryptoEngine);
  xadesReady = { xadesjs, DOMParser, cryptoEngine };
  return xadesReady;
}

async function signXml(unsignedXml, p12Buffer, pin) {
  const loaded = loadP12(p12Buffer, pin);
  const { xadesjs, DOMParser, cryptoEngine } = await getXades();
  const privateKey = await cryptoEngine.subtle.importKey(
    'pkcs8',
    loaded.pkcs8Der,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const xmlText = String(unsignedXml || '').trim();
  if (!xmlText) throw httpError('No hay XML para firmar.', 400);
  const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
  const signedXml = new xadesjs.SignedXml();
  const policy = signaturePolicy();
  await signedXml.Sign(
    { name: 'RSASSA-PKCS1-v1_5', hash: { name: 'SHA-256' } },
    privateKey,
    doc,
    {
      x509: [loaded.certificateDerB64],
      signingCertificate: loaded.certificateDerB64,
      signingTime: { value: new Date() },
      references: [{ hash: 'SHA-256', transforms: ['enveloped', 'exc-c14n'], uri: '' }],
      policy: {
        hash: policy.hash,
        digestValue: policy.digestValue,
        identifier: { value: policy.identifier },
      },
    }
  );
  return signedXml.toString();
}

module.exports = {
  loadP12,
  signXml,
  signaturePolicy,
};
