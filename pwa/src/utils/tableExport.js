import writeXlsxFile from 'write-excel-file';

function excelCell(value, header = false) {
  let cellValue = value;
  if (cellValue instanceof Date) cellValue = cellValue.toISOString().slice(0, 10);
  if (typeof cellValue === 'number' && !Number.isFinite(cellValue)) cellValue = '';
  if (cellValue == null) cellValue = '';
  const cell = { value: cellValue };
  if (header) cell.fontWeight = 'bold';
  return cell;
}

function buildSheetData(sheet) {
  const headers = sheet.columns.map((column) => excelCell(column.header, true));
  const dataRows = (sheet.rows || []).map((row) =>
    sheet.columns.map((column) => excelCell(column.value(row)))
  );
  return [headers, ...dataRows];
}

function safeSheetName(name) {
  return (
    String(name || 'Datos')
      .replace(/[\\/*?:[\]]/g, '_')
      .slice(0, 31) || 'Datos'
  );
}

/**
 * @param {{ filename: string, sheets: Array<{ name: string, columns: Array<{ header: string, value: (row: unknown) => unknown }>, rows: unknown[] }> }} opts
 */
export async function exportTableToExcel({ filename, sheets }) {
  const safeFilename = String(filename || 'export').replace(/[\\/*?:[\]]/g, '_');
  const fileName = `${safeFilename}.xlsx`;

  if (sheets.length === 1) {
    const sheet = sheets[0];
    await writeXlsxFile(buildSheetData(sheet), {
      fileName,
      sheet: safeSheetName(sheet.name),
    });
    return;
  }

  await writeXlsxFile(
    sheets.map((sheet) => buildSheetData(sheet)),
    {
      fileName,
      sheets: sheets.map((sheet) => safeSheetName(sheet.name)),
    }
  );
}

/**
 * Obtiene todas las filas de un listado paginado en el servidor.
 * @param {(params: { limit: number, offset: number }) => Promise<{ rows?: unknown[], total?: number }>} fetchPage
 * @param {number} [pageSize]
 */
export async function fetchAllPaginatedRows(fetchPage, pageSize = 200) {
  const all = [];
  let offset = 0;
  let total = null;
  for (;;) {
    const data = await fetchPage({ limit: pageSize, offset });
    const rows = data?.rows || [];
    if (total == null) total = Number(data?.total ?? rows.length);
    all.push(...rows);
    if (!rows.length || all.length >= total) break;
    offset += rows.length;
  }
  return all;
}

export function isoDate(value) {
  if (value == null || value === '') return '';
  const s = String(value).trim();
  const m = s.match(/^(\d{4}-\d{2}-\d{2})/);
  if (m) return m[1];
  const t = Date.parse(s);
  if (!Number.isNaN(t)) return new Date(t).toISOString().slice(0, 10);
  return s;
}

export function fmtMoneyCrc(value) {
  return Number(value || 0).toLocaleString('es-CR', { style: 'currency', currency: 'CRC' });
}

export function fmtQtyEs(value) {
  return Number(value || 0).toLocaleString('es-CR', { minimumFractionDigits: 0, maximumFractionDigits: 3 });
}

export function activeLabel(isActive) {
  return isActive ? 'Activo' : 'Inactivo';
}
