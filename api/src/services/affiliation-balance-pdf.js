const fs = require('fs');
const PDFDocument = require('pdfkit');

const REGULAR_FONT = 'C:\\Windows\\Fonts\\arial.ttf';
const BOLD_FONT = 'C:\\Windows\\Fonts\\arialbd.ttf';

function colones(cents) {
  const amount = Number(cents || 0) / 100;
  return amount.toLocaleString('es-CR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function formatDate(iso) {
  const [year, month, day] = String(iso || '').slice(0, 10).split('-');
  if (!year || !month || !day) return '';
  return `${day}/${month}/${year}`;
}

function percentLabel(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return '';
  return `${number.toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1')}%`;
}

function movementLabel(movement) {
  if (movement.kind === 'rebajo') {
    const percent = percentLabel(movement.percent);
    return percent ? `Rebajo por afiliación ${percent}` : 'Rebajo por afiliación';
  }
  return 'Aporte';
}

function buildAffiliationBalancePdf(statement) {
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

    doc.font(bold).fontSize(16).text(statement.organization_name || 'Asociación', { align: 'center' });
    doc.moveDown(0.3);
    doc.font(bold).fontSize(13).text('Saldos de afiliación', { align: 'center' });
    doc.moveDown(0.6);

    const meta = [
      ['Asociado', statement.associate_name],
      ...(statement.associate_number ? [['Código de asociado', statement.associate_number]] : []),
      ['Identificación', statement.associate_id_number || '—'],
      ['Fecha', formatDate(statement.statement_date)],
      ['Afiliado desde', formatDate(statement.affiliated_on)],
      ['Monto original', money(statement.original_cents)],
    ];
    meta.forEach(([label, value]) => {
      doc.font(bold).fontSize(10).text(`${label}: `, { continued: true });
      doc.font(body).text(String(value || '—'));
    });
    doc.moveDown(0.8);

    const columns = [
      { key: 'date', label: 'Fecha', width: 110, align: 'left' },
      { key: 'concept', label: 'Aporte', width: pageWidth - 230, align: 'left' },
      { key: 'amount', label: 'Monto', width: 120, align: 'right' },
    ];
    let y = doc.y;
    doc.rect(left, y, pageWidth, 22).fill('#f1f5f9');
    doc.fillColor('#000000').font(bold).fontSize(9);
    let x = left;
    columns.forEach((column) => {
      doc.text(column.label, x + 4, y + 6, { width: column.width - 8, align: column.align });
      x += column.width;
    });
    y += 22;

    const movements = statement.movements || [];
    doc.font(body).fontSize(10);
    if (!movements.length) {
      doc.fillColor('#000000').text('Sin aportes registrados.', left + 4, y + 6);
      y += 24;
    }
    movements.forEach((movement, index) => {
      if (y > doc.page.height - 120) {
        doc.addPage();
        y = doc.page.margins.top;
      }
      if (index % 2 === 1) doc.rect(left, y, pageWidth, 22).fill('#f8fafc');
      doc.fillColor('#000000');
      const cells = {
        date: formatDate(movement.movement_on),
        concept: movementLabel(movement),
        amount: money(movement.amount_cents),
      };
      x = left;
      columns.forEach((column) => {
        doc.text(String(cells[column.key] ?? ''), x + 4, y + 6, {
          width: column.width - 8,
          align: column.align,
        });
        x += column.width;
      });
      y += 22;
    });

    y += 12;
    doc.rect(left, y, pageWidth, 36).stroke('#cbd5e1');
    doc.font(bold).fontSize(11).fillColor('#000000');
    doc.text('Saldo de afiliación', left + 12, y + 12, { width: 220 });
    doc.text(money(statement.balance_cents), left + 240, y + 12, { width: pageWidth - 260, align: 'right' });
    doc.end();
  });
}

module.exports = { buildAffiliationBalancePdf };
