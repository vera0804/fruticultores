const fs = require('fs');
const PDFDocument = require('pdfkit');

const REGULAR_FONT = 'C:\\Windows\\Fonts\\arial.ttf';
const BOLD_FONT = 'C:\\Windows\\Fonts\\arialbd.ttf';

function colones(cents) {
  const amount = Number(cents || 0) / 100;
  return amount.toLocaleString('es-CR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function kilos(cents) {
  return colones(cents);
}

function formatDate(iso) {
  const [year, month, day] = String(iso || '').slice(0, 10).split('-');
  if (!year || !month || !day) return '';
  return `${day}/${month}/${year}`;
}

function buildSelectionPdf(receipt) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48 });
    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const hasArial = fs.existsSync(REGULAR_FONT);
    if (hasArial) {
      doc.registerFont('Body', REGULAR_FONT);
      doc.registerFont('BodyBold', fs.existsSync(BOLD_FONT) ? BOLD_FONT : REGULAR_FONT);
    }
    const body = hasArial ? 'Body' : 'Helvetica';
    const bold = hasArial ? 'BodyBold' : 'Helvetica-Bold';
    const money = (cents) => `${hasArial ? '₡' : 'CRC '}${colones(cents)}`;

    const pageWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;
    const left = doc.page.margins.left;

    doc.font(bold).fontSize(16).text(receipt.organization_name || 'Asociación', { align: 'center' });
    doc.moveDown(0.3);
    doc.font(bold).fontSize(13).text('Recibo de selección de fruta', { align: 'center' });
    if (receipt.voided) {
      doc.moveDown(0.2);
      doc.font(bold).fontSize(12).fillColor('#9f1239').text('Anulado', { align: 'center' });
      doc.fillColor('#000000');
    }
    doc.moveDown(0.2);
    doc.font(body).fontSize(10).fillColor('#334155').text('Documento para el asociado', { align: 'center' });
    doc.fillColor('#000000');
    doc.moveDown(0.8);

    const meta = [
      ['Recibo', receipt.receipt_number],
      ['Fecha y hora', `${formatDate(receipt.receipt_date)} ${receipt.receipt_time || ''}`.trim()],
      ...(receipt.edited_date ? [['Edición', `${formatDate(receipt.edited_date)} ${receipt.edited_time || ''}`.trim()]] : []),
      ['Asociado', receipt.associate_name],
      ...(receipt.associate_number ? [['Código de asociado', receipt.associate_number]] : []),
      ['Identificación', receipt.associate_id_number || '—'],
      ['Lote', receipt.lot_number],
      ['Fruta', receipt.fruit_name],
      ...(receipt.responsible_name ? [['Responsable', receipt.responsible_name]] : []),
      ['Recepción', formatDate(receipt.received_on)],
      ...(receipt.voided
        ? [['Anulación', `${formatDate(receipt.voided_date)} ${receipt.voided_time || ''}`.trim() || 'Anulado']]
        : []),
    ];
    meta.forEach(([label, value]) => {
      doc.font(bold).fontSize(10).text(`${label}: `, { continued: true });
      doc.font(body).text(String(value || '—'));
    });
    doc.moveDown(0.8);

    const columns = [
      { key: 'caliber', label: 'Calibre', width: 120, align: 'left' },
      { key: 'kilos', label: 'Kilos', width: 70, align: 'right' },
      { key: 'price', label: 'Precio/kg', width: 80, align: 'right' },
      { key: 'subtotal', label: 'Subtotal', width: 80, align: 'right' },
      { key: 'iva', label: 'IVA 1%', width: 70, align: 'right' },
      { key: 'total', label: 'Total', width: pageWidth - 420, align: 'right' },
    ];

    function drawHeader(y) {
      doc.rect(left, y, pageWidth, 22).fill('#f1f5f9');
      doc.fillColor('#000000').font(bold).fontSize(9);
      let x = left;
      columns.forEach((column) => {
        doc.text(column.label, x + 4, y + 6, { width: column.width - 8, align: column.align });
        x += column.width;
      });
      return y + 22;
    }

    let y = drawHeader(doc.y);
    doc.font(body).fontSize(9);
    (receipt.lines || []).forEach((line, index) => {
      if (y > doc.page.height - 140) {
        doc.addPage();
        y = drawHeader(doc.page.margins.top);
        doc.font(body).fontSize(9);
      }
      if (index % 2 === 1) doc.rect(left, y, pageWidth, 20).fill('#f8fafc');
      doc.fillColor('#000000');
      const cells = {
        caliber: line.caliber_name,
        kilos: kilos(line.kilos_cents),
        price: money(line.price_cents),
        subtotal: money(line.subtotal_cents),
        iva: money(line.iva_cents),
        total: money(line.total_cents),
      };
      let x = left;
      columns.forEach((column) => {
        doc.text(String(cells[column.key] ?? ''), x + 4, y + 5, {
          width: column.width - 8,
          align: column.align,
        });
        x += column.width;
      });
      y += 20;
    });

    const withheld = (receipt.affiliation_withholding_cents || 0) > 0;
    const percentNumber = Number(receipt.affiliation_percent);
    const percentText = Number.isFinite(percentNumber) && percentNumber > 0
      ? ` ${percentNumber.toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1')}%`
      : '';
    y += 8;
    doc.rect(left, y, pageWidth, withheld ? 108 : 72).stroke('#cbd5e1');
    const totals = [
      ['Kilos', kilos(receipt.total_kilos_cents)],
      ['Subtotal', money(receipt.subtotal_cents)],
      ['IVA', money(receipt.iva_cents)],
      ['Total del recibo', money(receipt.total_cents)],
    ];
    if (withheld) {
      totals.push(
        [`Rebajo por afiliación${percentText}`, money(receipt.affiliation_withholding_cents)],
        ['Monto a pagar', money(receipt.amount_payable_cents)],
      );
    }
    totals.forEach((row, index) => {
      const rowY = y + 8 + index * 15;
      doc.font(index === totals.length - 1 ? bold : body).fontSize(10);
      doc.text(row[0], left + 12, rowY, { width: 260 });
      doc.text(row[1], left + 280, rowY, { width: pageWidth - 300, align: 'right' });
    });
    doc.end();
  });
}

module.exports = { buildSelectionPdf };
