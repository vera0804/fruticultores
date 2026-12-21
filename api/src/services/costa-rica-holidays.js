const COSTA_RICA_HOLIDAYS = [
  { name: 'Año Nuevo', month: 1, day: 1, year: null, pay_kind: 'obligatorio' },
  { name: 'Jueves Santo', month: 3, day: 25, year: 2027, pay_kind: 'obligatorio' },
  { name: 'Viernes Santo', month: 3, day: 26, year: 2027, pay_kind: 'obligatorio' },
  { name: 'Día de Juan Santamaría', month: 4, day: 11, year: null, pay_kind: 'obligatorio' },
  { name: 'Día del Trabajador', month: 5, day: 1, year: null, pay_kind: 'obligatorio' },
  { name: 'Anexión del Partido de Nicoya', month: 7, day: 25, year: null, pay_kind: 'obligatorio' },
  { name: 'Virgen de los Ángeles', month: 8, day: 2, year: null, pay_kind: 'no_obligatorio' },
  { name: 'Día de la Madre', month: 8, day: 15, year: null, pay_kind: 'obligatorio' },
  { name: 'Día de la Persona Negra y la Cultura Afrocostarricense', month: 8, day: 31, year: null, pay_kind: 'no_obligatorio' },
  { name: 'Día de la Independencia', month: 9, day: 15, year: null, pay_kind: 'obligatorio' },
  { name: 'Abolición del Ejército', month: 12, day: 1, year: null, pay_kind: 'no_obligatorio' },
  { name: 'Navidad', month: 12, day: 25, year: null, pay_kind: 'obligatorio' },
];

async function seedCostaRicaHolidays(db, clientId) {
  for (const holiday of COSTA_RICA_HOLIDAYS) {
    await db.query(
      `INSERT INTO holidays (client_id, name, month, day, year, pay_kind)
       SELECT $1::uuid, $2, $3, $4, $5, $6
       WHERE NOT EXISTS (
         SELECT 1
         FROM holidays existing
         WHERE existing.client_id = $1::uuid
           AND existing.month = $3
           AND existing.day = $4
           AND existing.year IS NOT DISTINCT FROM $5
       )`,
      [clientId, holiday.name, holiday.month, holiday.day, holiday.year, holiday.pay_kind]
    );
  }
}

module.exports = {
  COSTA_RICA_HOLIDAYS,
  seedCostaRicaHolidays,
};
