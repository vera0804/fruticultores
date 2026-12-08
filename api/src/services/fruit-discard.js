'use strict';

function excludeDiscardStock(stockAlias = 's') {
  return `NOT EXISTS (
    SELECT 1
    FROM calibers discard_caliber
    WHERE discard_caliber.id = ${stockAlias}.caliber_id
      AND discard_caliber.client_id = ${stockAlias}.client_id
      AND lower(public.unaccent(btrim(discard_caliber.name))) = 'desecho'
  )`;
}

function excludeDiscardName(nameAlias = 'c') {
  return `lower(public.unaccent(btrim(${nameAlias}.name))) <> 'desecho'`;
}

function isDiscardName(name) {
  return String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim() === 'desecho';
}

module.exports = { excludeDiscardStock, excludeDiscardName, isDiscardName };
