'use strict';

const PDFDocument = require('pdfkit');
const { DOCUMENT_LABELS } = require('../fe/catalogs');

function money(value) {
  const number = Number(value || 0);
  return `CRC ${number.toLocaleString('es-CR', { minimumFractionDigits: 2, maximumFractionDigits: 5 })}`;
}

function buildFePdf(document) {
  const payload = document.payload || {};
  return new Promise((resolve, reject) => {
    const pdf = new PDFDocument({ size: 'A4', margin: 48 });
    const chunks = [];
    pdf.on('data', (chunk) => chunks.push(chunk));
    pdf.on('end', () => resolve(Buffer.concat(chunks)));
    pdf.on('error', reject);
    pdf.fontSize(16).text(DOCUMENT_LABELS[document.document_type] || 'Comprobante electrónico', { align: 'left' });
    pdf.moveDown(0.4);
    pdf.fontSize(10).fillColor('#333');
    pdf.text(`Clave: ${document.clave}`);
    pdf.text(`Consecutivo: ${document.consecutive}`);
    pdf.text(`Estado: ${document.fiscal_status}`);
    pdf.text('Ambiente: STAG. Este PDF es la representación del XML guardado.');
    pdf.moveDown();
    const issuer = payload.issuer;
    if (issuer) {
      pdf.fontSize(12).text('Emisor');
      pdf.fontSize(10).text(`${issuer.name} · ${issuer.identification}`);
    }
    if (payload.receiver) {
      pdf.moveDown(0.4);
      pdf.fontSize(12).text('Receptor');
      pdf.fontSize(10).text(`${payload.receiver.name} · ${payload.receiver.identification}`);
    }
    if (payload.supplierName) {
      pdf.moveDown(0.4);
      pdf.fontSize(12).text('Proveedor del comprobante recibido');
      pdf.fontSize(10).text(`${payload.supplierName} · ${payload.supplierIdentification || ''}`);
    }
    const lines = Array.isArray(payload.lines) ? payload.lines : [];
    if (lines.length) {
      pdf.moveDown();
      pdf.fontSize(12).text('Líneas');
      pdf.fontSize(9);
      lines.forEach((line, index) => {
        pdf.moveDown(0.3);
        pdf.text(`${index + 1}. ${line.description}`);
        pdf.text(`CABYS ${line.cabysCode} · ${line.quantity} ${line.unit || 'Kg'} · ${money(line.unitPrice)} · IVA ${line.taxPercentage}%`);
      });
    }
    pdf.moveDown();
    pdf.fontSize(12).text(`Total ${money(document.total_amount)}`);
    if (document.mh_message) {
      pdf.moveDown();
      pdf.fontSize(10).text(`Mensaje de Hacienda: ${document.mh_message}`);
    }
    pdf.end();
  });
}

module.exports = { buildFePdf };
