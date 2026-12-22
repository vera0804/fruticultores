'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { splitOccasionalHours, occasionalAmount, fixedClockPay } = require('../src/services/attendance-pay');
const { parseAttendanceXml, buildDayFromPunches } = require('../src/services/attendance-xml');

const holidays = [
  { name: 'Navidad', month: 12, day: 25, year: null, pay_kind: 'obligatorio' },
  { name: 'Abolición del Ejército', month: 12, day: 1, year: null, pay_kind: 'no_obligatorio' },
];

describe('pago de jornadas del reloj', () => {
  it('parte las horas del ocasional y paga el feriado obligatorio', () => {
    const monday = splitOccasionalHours({ hours: 12, date: '2026-12-07', holidays, hourlyRate: 1000 });
    assert.equal(monday[0].qty, 10);
    assert.equal(monday[1].pay_kind, 'extra');
    assert.equal(monday[1].rate_applied, 1500);
    assert.equal(occasionalAmount(monday), 13000);

    const friday = splitOccasionalHours({ hours: 9, date: '2026-12-04', holidays, hourlyRate: 1000 });
    assert.equal(friday[0].qty, 8);
    assert.equal(friday[1].qty, 1);

    const holiday = splitOccasionalHours({ hours: 11, date: '2026-12-25', holidays, hourlyRate: 1000 });
    assert.equal(holiday[0].pay_kind, 'feriado');
    assert.equal(holiday[0].rate_applied, 2000);
    assert.equal(holiday[1].pay_kind, 'extra_feriado');
    assert.equal(holiday[1].rate_applied, 3000);
    assert.equal(occasionalAmount(holiday), 25000);

    const ordinaryHoliday = splitOccasionalHours({ hours: 8, date: '2026-12-01', holidays, hourlyRate: 1000 });
    assert.equal(ordinaryHoliday.length, 1);
    assert.equal(ordinaryHoliday[0].pay_kind, 'ordinaria');
  });

  it('al fijo solo le paga extras y el feriado obligatorio', () => {
    const normal = fixedClockPay({ hours: 10, date: '2026-12-07', holidays, monthlyAmount: 480000 });
    assert.equal(normal.amount, 0);

    const extra = fixedClockPay({ hours: 12, date: '2026-12-07', holidays, monthlyAmount: 480000 });
    assert.equal(extra.payroll_extra_hours, 2);
    assert.equal(extra.amount, 6000);

    const holiday = fixedClockPay({ hours: 8, date: '2026-12-25', holidays, monthlyAmount: 480000 });
    assert.equal(holiday.payroll_day_kind, 'holiday');
    assert.equal(holiday.amount, 16000);
  });

  it('lee el XML y deja en revisión la jornada incompleta', () => {
    const xml = `<?xml version="1.0"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
<Worksheet ss:Name="Detalles de Asistencia"><Table>
<Row><Cell><Data ss:Type="String">Fecha de Inicio</Data></Cell><Cell><Data ss:Type="String">2026-12-01</Data></Cell><Cell><Data ss:Type="String">Fecha de Fin</Data></Cell><Cell><Data ss:Type="String">2026-12-31</Data></Cell></Row>
<Row><Cell><Data ss:Type="String">Núm.</Data></Cell><Cell><Data ss:Type="String">ID</Data></Cell><Cell><Data ss:Type="String">Nombre</Data></Cell><Cell><Data ss:Type="String">Hora de Asistencia</Data></Cell><Cell><Data ss:Type="String">Tipo de Asistencia</Data></Cell><Cell><Data ss:Type="String">Estado de Asistencia</Data></Cell></Row>
<Row><Cell><Data ss:Type="Number">1</Data></Cell><Cell><Data ss:Type="Number">17</Data></Cell><Cell><Data ss:Type="String">Heiner Abarca</Data></Cell><Cell><Data ss:Type="String">2026-12-01 06:00:00</Data></Cell><Cell><Data ss:Type="String">FP</Data></Cell><Cell><Data ss:Type="String">Registrar entrada</Data></Cell></Row>
<Row><Cell><Data ss:Type="Number">2</Data></Cell><Cell><Data ss:Type="Number">17</Data></Cell><Cell><Data ss:Type="String">Heiner Abarca</Data></Cell><Cell><Data ss:Type="String">2026-12-01 16:00:00</Data></Cell><Cell><Data ss:Type="String">FP</Data></Cell><Cell><Data ss:Type="String">Registrar salida</Data></Cell></Row>
<Row><Cell><Data ss:Type="Number">3</Data></Cell><Cell><Data ss:Type="Number">20</Data></Cell><Cell><Data ss:Type="String">Henry N</Data></Cell><Cell><Data ss:Type="String">2026-12-05 06:10:00</Data></Cell><Cell><Data ss:Type="String">FP</Data></Cell><Cell><Data ss:Type="String">Registrar entrada</Data></Cell></Row>
</Table></Worksheet></Workbook>`;
    const parsed = parseAttendanceXml(xml);
    assert.equal(parsed.punches.length, 3);
    assert.equal(parsed.punches[0].device_user_id, '17');
    assert.equal(parsed.observed_to, '2026-12-05');

    const complete = buildDayFromPunches(parsed.punches.filter((punch) => punch.device_user_id === '17'));
    assert.equal(complete.status, 'completa');
    assert.equal(complete.worked_minutes, 600);

    const missing = buildDayFromPunches(parsed.punches.filter((punch) => punch.device_user_id === '20'));
    assert.equal(missing.status, 'revision');
    assert.match(missing.review_reason, /salida/);
  });
});
