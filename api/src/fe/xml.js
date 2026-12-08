'use strict';

const { XMLBuilder } = require('fast-xml-parser');
const {
  digitsOnly,
  normalizeIdentification,
  pad,
  xmlDateTimeCostaRica,
  httpError,
} = require('./consecutive');
const {
  CREDIT_CONDITIONS,
  REFERENCE_CODES,
  REFERENCE_DOCUMENT_TYPES,
  pad2,
  hasCode,
  resolveTariff,
  EXEMPT_TARIFFS,
} = require('./catalogs');

const DOC_SCHEMAS = {
  '01': ['FacturaElectronica', 'https://cdn.comprobanteselectronicos.go.cr/xml-schemas/v4.4/facturaElectronica'],
  '02': ['NotaDebitoElectronica', 'https://cdn.comprobanteselectronicos.go.cr/xml-schemas/v4.4/notaDebitoElectronica'],
  '03': ['NotaCreditoElectronica', 'https://cdn.comprobanteselectronicos.go.cr/xml-schemas/v4.4/notaCreditoElectronica'],
  '04': ['TiqueteElectronico', 'https://cdn.comprobanteselectronicos.go.cr/xml-schemas/v4.4/tiqueteElectronico'],
  '08': ['FacturaElectronicaCompra', 'https://cdn.comprobanteselectronicos.go.cr/xml-schemas/v4.4/facturaElectronicaCompra'],
};

const MESSAGE_NS = 'https://cdn.comprobanteselectronicos.go.cr/xml-schemas/v4.4/mensajeReceptor';

const UNIT_ALIASES = {
  kg: 'Kg',
  kilo: 'Kg',
  kilogramo: 'Kg',
  g: 'G',
  gramo: 'G',
  l: 'L',
  lt: 'L',
  litro: 'L',
  unid: 'Unid',
  unidad: 'Unid',
  sp: 'Sp',
  servicio: 'Sp',
};

function money(value) {
  return Number(value || 0).toFixed(5);
}

function quantity(value) {
  return Number(value || 0).toFixed(3);
}

function round5(value) {
  return Number(Number(value || 0).toFixed(5));
}

function round3(value) {
  return Number(Number(value || 0).toFixed(3));
}

function tarifa(value) {
  return Number(value || 0).toFixed(2);
}

function activityCode(raw) {
  const trimmed = String(raw || '').trim().replace(',', '.');
  if (/^\d{6}$/.test(trimmed)) return trimmed;
  if (/^\d{4}\.\d$/.test(trimmed)) return trimmed;
  return '';
}

function haciendaUnit(unit, allowed) {
  const raw = String(unit || '').trim();
  if (allowed && allowed.has(raw)) return raw;
  const alias = UNIT_ALIASES[raw.toLowerCase()];
  if (alias && (!allowed || allowed.has(alias))) return alias;
  throw httpError(
    `La unidad «${raw || 'vacía'}» no está en el catálogo del XSD. En Productos el kilogramo queda como kg y se envía Kg.`,
    400
  );
}

function geoCode(officialCode, width, label) {
  const digits = digitsOnly(officialCode);
  if (!digits) throw httpError(`Falta el código oficial de ${label}.`, 400);
  const code = pad(digits, width);
  if (width === 1 && !/^[1-9]$/.test(code)) throw httpError(`La provincia ${label} no tiene un código de un dígito.`, 400);
  if (width === 2 && !/^\d{2}$/.test(code)) throw httpError(`El código de ${label} debe tener dos dígitos.`, 400);
  return code;
}

function phoneNode(phone) {
  const digits = digitsOnly(phone);
  if (digits.length < 8 || digits.length > 20) return null;
  return { CodigoPais: '506', NumTelefono: digits.slice(-20) };
}

function partyNode(party, { emailRequired = false, nameMin = 3 } = {}) {
  const name = String(party.name || '').trim().slice(0, 100);
  if (name.length < nameMin) throw httpError('El nombre debe tener al menos 5 caracteres en el emisor y 3 en el receptor.', 400);
  const identification = normalizeIdentification(party.identification);
  if (!identification) throw httpError('Falta la identificación.', 400);
  const address = String(party.address || '').trim().slice(0, 250);
  if (address.length < 5) {
    throw httpError('Las otras señas de la dirección deben tener al menos 5 caracteres.', 400);
  }
  const ubicacion = {
    Provincia: geoCode(party.provinceCode, 1, 'provincia'),
    Canton: geoCode(party.cantonCode, 2, 'cantón'),
    Distrito: geoCode(party.districtCode, 2, 'distrito'),
  };
  const barrio = String(party.neighborhood || party.barrio || '').trim().slice(0, 50);
  if (barrio) {
    if (barrio.length < 5) throw httpError('El barrio debe tener al menos 5 caracteres.', 400);
    ubicacion.Barrio = barrio;
  }
  ubicacion.OtrasSenas = address;
  const node = {
    Nombre: name,
    Identificacion: {
      Tipo: pad2(party.idType),
      Numero: identification,
    },
    Ubicacion: ubicacion,
  };
  const phone = phoneNode(party.phone);
  if (phone) node.Telefono = phone;
  const email = String(party.email || '').trim();
  if (emailRequired && !email) throw httpError('Falta el correo del emisor.', 400);
  if (email) node.CorreoElectronico = email.slice(0, 160);
  return node;
}

function computeLine(line, allowedUnits) {
  const qty = round3(line.quantity);
  const price = round5(line.unitPrice);
  if (!(qty > 0) || !(price > 0)) throw httpError('Cada línea necesita cantidad y precio mayores que cero.', 400);
  const cabys = digitsOnly(line.cabysCode);
  if (!/^\d{13}$/.test(cabys)) throw httpError('Cada línea necesita el CABYS de 13 dígitos del producto.', 400);
  const tariff = resolveTariff(line.taxPercentage, line.taxTariffCode);
  const gross = round5(qty * price);
  const tax = tariff.exempt ? 0 : round5((gross * tariff.rate) / 100);
  const detail = String(line.description || '').trim().slice(0, 200);
  if (detail.length < 3) throw httpError('El detalle de la línea debe tener al menos 3 caracteres.', 400);
  const gravada = tax > 0 && !EXEMPT_TARIFFS.has(tariff.code);
  return {
    quantity: qty,
    unitPrice: price,
    unit: haciendaUnit(line.unit || 'kg', allowedUnits),
    description: detail,
    cabysCode: cabys,
    gross,
    subtotal: gross,
    taxCode: '01',
    taxTariffCode: tariff.code,
    taxRate: tariff.rate,
    tax,
    lineTotal: round5(gross + tax),
    gravada,
    service: cabys.charAt(0) >= '5' && cabys.charAt(0) <= '9',
    commercialCode: String(line.commercialCode || line.commercial_code || '').trim().slice(0, 20),
  };
}

function buildResumen(lines, payment) {
  let mercGravada = 0;
  let mercExenta = 0;
  let servGravado = 0;
  let servExento = 0;
  const taxes = new Map();
  for (const line of lines) {
    if (line.gravada) {
      if (line.service) servGravado += line.gross;
      else mercGravada += line.gross;
      const key = `${line.taxCode}|${line.taxTariffCode}`;
      taxes.set(key, round5((taxes.get(key) || 0) + line.tax));
    } else if (line.service) servExento += line.gross;
    else mercExenta += line.gross;
  }
  const totalGravado = round5(servGravado + mercGravada);
  const totalExento = round5(servExento + mercExenta);
  const totalVenta = round5(totalGravado + totalExento);
  const totalImpuesto = round5([...taxes.values()].reduce((sum, amount) => sum + amount, 0));
  const resumen = {
    CodigoTipoMoneda: { CodigoMoneda: 'CRC', TipoCambio: money(1) },
  };
  if (servGravado > 0) resumen.TotalServGravados = money(servGravado);
  if (servExento > 0) resumen.TotalServExentos = money(servExento);
  if (mercGravada > 0) resumen.TotalMercanciasGravadas = money(mercGravada);
  if (mercExenta > 0) resumen.TotalMercanciasExentas = money(mercExenta);
  if (totalGravado > 0) resumen.TotalGravado = money(totalGravado);
  if (totalExento > 0) resumen.TotalExento = money(totalExento);
  resumen.TotalVenta = money(totalVenta);
  resumen.TotalDescuentos = money(0);
  resumen.TotalVentaNeta = money(totalVenta);
  if (taxes.size) {
    resumen.TotalDesgloseImpuesto = [...taxes.entries()].map(([key, amount]) => {
      const [codigo, tarifaCode] = key.split('|');
      return {
        Codigo: codigo,
        CodigoTarifaIVA: tarifaCode,
        TotalMontoImpuesto: money(amount),
      };
    });
    resumen.TotalImpuesto = money(totalImpuesto);
  }
  if (payment) resumen.MedioPago = payment;
  resumen.TotalComprobante = money(round5(totalVenta + totalImpuesto));
  return { resumen, total: round5(totalVenta + totalImpuesto) };
}

function buildPayment(payload, total) {
  const code = pad2(payload.paymentCode);
  const node = { TipoMedioPago: code };
  if (code === '99') {
    const other = String(payload.paymentOther || '').trim();
    if (other.length < 3 || other.length > 100) {
      throw httpError('El medio de pago 99 necesita una descripción de 3 a 100 caracteres.', 400);
    }
    node.MedioPagoOtros = other;
  }
  if (!CREDIT_CONDITIONS.has(pad2(payload.saleCondition))) node.TotalMedioPago = money(total);
  return node;
}

function buildReference(reference, issuedAt) {
  if (!reference) return null;
  const tipo = pad2(reference.documentType);
  const code = pad2(reference.code);
  if (!hasCode(REFERENCE_DOCUMENT_TYPES, tipo)) throw httpError('El tipo de documento de referencia no es válido.', 400);
  if (!hasCode(REFERENCE_CODES, code)) throw httpError('El código de referencia no es válido.', 400);
  const node = { TipoDocIR: tipo };
  if (tipo === '99') {
    const other = String(reference.documentTypeOther || '').trim();
    if (other.length < 5) throw httpError('El tipo de referencia 99 necesita una descripción de al menos 5 caracteres.', 400);
    node.TipoDocRefOTRO = other.slice(0, 100);
  }
  const number = String(reference.number || reference.clave || '').trim();
  if (!number || number.length > 50) throw httpError('El número del documento de referencia es obligatorio y admite hasta 50 caracteres.', 400);
  const reason = String(reference.reason || '').trim();
  if (reason.length < 3 || reason.length > 180) throw httpError('La razón de la referencia debe tener entre 3 y 180 caracteres.', 400);
  node.Numero = number;
  const referenceDate = String(reference.issuedAt || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(referenceDate)) node.FechaEmisionIR = `${referenceDate}T00:00:00-06:00`;
  else if (/^\d{4}-\d{2}-\d{2}T/.test(referenceDate)) node.FechaEmisionIR = referenceDate;
  else node.FechaEmisionIR = xmlDateTimeCostaRica(issuedAt);
  node.Codigo = code;
  if (code === '99') {
    const other = String(reference.codeOther || reason).trim();
    if (other.length < 5) throw httpError('El código de referencia 99 necesita una descripción de al menos 5 caracteres.', 400);
    node.CodigoReferenciaOTRO = other.slice(0, 100);
  }
  node.Razon = reason;
  return node;
}

function buildComprobanteXml(payload, allowedUnits) {
  const schema = DOC_SCHEMAS[payload.documentType];
  if (!schema) throw httpError('Ese tipo de comprobante no está en esta etapa.', 400);
  const [root, ns] = schema;
  const lines = (payload.lines || []).map((line) => computeLine(line, allowedUnits));
  if (!lines.length) throw httpError('El comprobante no tiene líneas.', 400);
  const activity = activityCode(payload.activityCode);
  if (payload.documentType !== '08' && activity.length !== 6) {
    throw httpError('El código de actividad del emisor debe tener 6 caracteres, por ejemplo 4620.0.', 400);
  }
  const paymentPreview = { TipoMedioPago: pad2(payload.paymentCode) };
  const { resumen, total } = buildResumen(lines, paymentPreview);
  resumen.MedioPago = buildPayment(payload, total);

  const doc = {
    Clave: payload.clave,
    ProveedorSistemas: String(payload.proveedorSistemas || '').trim().slice(0, 20),
  };
  if (!doc.ProveedorSistemas) throw httpError('Falta la cédula del proveedor de sistemas.', 400);
  if (activity.length === 6) doc.CodigoActividadEmisor = activity;
  const receiverActivity = activityCode(payload.receiverActivityCode);
  if (payload.receiver && payload.documentType !== '04' && receiverActivity.length === 6) {
    doc.CodigoActividadReceptor = receiverActivity;
  }
  doc.NumeroConsecutivo = payload.consecutive;
  doc.FechaEmision = xmlDateTimeCostaRica(payload.issuedAt);
  doc.Emisor = partyNode(payload.issuer, { emailRequired: true, nameMin: 5 });
  if (payload.receiver) doc.Receptor = partyNode(payload.receiver, { nameMin: 3 });
  else if (payload.documentType === '01' || payload.documentType === '08') {
    throw httpError('Este comprobante exige receptor.', 400);
  }
  doc.CondicionVenta = pad2(payload.saleCondition);
  if (doc.CondicionVenta === '99') {
    const other = String(payload.saleConditionOther || '').trim();
    if (other.length < 5 || other.length > 100) {
      throw httpError('La condición 99 necesita una descripción de 5 a 100 caracteres.', 400);
    }
    doc.CondicionVentaOtros = other;
  }
  if (CREDIT_CONDITIONS.has(doc.CondicionVenta)) {
    const days = Number(payload.creditTermDays);
    if (!Number.isInteger(days) || days < 0 || days > 99999) {
      throw httpError('Esa condición de venta exige el plazo de crédito en días.', 400);
    }
    doc.PlazoCredito = days;
  }
  doc.DetalleServicio = {
    LineaDetalle: lines.map((line, index) => {
      const detail = {
        NumeroLinea: index + 1,
        CodigoCABYS: line.cabysCode,
      };
      if (line.commercialCode) {
        detail.CodigoComercial = { Tipo: '04', Codigo: line.commercialCode };
      }
      detail.Cantidad = quantity(line.quantity);
      detail.UnidadMedida = line.unit;
      detail.Detalle = line.description;
      detail.PrecioUnitario = money(line.unitPrice);
      detail.MontoTotal = money(line.gross);
      detail.SubTotal = money(line.subtotal);
      detail.BaseImponible = money(line.subtotal);
      detail.Impuesto = {
        Codigo: line.taxCode,
        CodigoTarifaIVA: line.taxTariffCode,
        Tarifa: tarifa(line.taxRate),
        Monto: money(line.tax),
      };
      if (payload.documentType !== '08') detail.ImpuestoAsumidoEmisorFabrica = money(0);
      detail.ImpuestoNeto = money(line.tax);
      detail.MontoTotalLinea = money(line.lineTotal);
      return detail;
    }),
  };
  doc.ResumenFactura = resumen;
  const reference = buildReference(payload.reference, payload.issuedAt);
  if (payload.documentType === '02' || payload.documentType === '03' || payload.documentType === '08') {
    if (!reference) throw httpError('Este comprobante exige el documento de referencia.', 400);
  }
  if (reference) doc.InformacionReferencia = reference;

  const builder = new XMLBuilder({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    format: false,
    suppressEmptyNode: true,
  });
  const xml = builder.build({
    [root]: {
      '@_xmlns': ns,
      '@_xmlns:ds': 'http://www.w3.org/2000/09/xmldsig#',
      '@_xmlns:xsd': 'http://www.w3.org/2001/XMLSchema',
      '@_xmlns:xsi': 'http://www.w3.org/2001/XMLSchema-instance',
      ...doc,
    },
  });
  return {
    xml: `<?xml version="1.0" encoding="UTF-8"?>${xml}`,
    total,
    lines,
  };
}

function buildMensajeReceptorXml(payload) {
  const messageCode = Number(payload.messageCode);
  if (![1, 2, 3].includes(messageCode)) throw httpError('El mensaje receptor debe ser 1, 2 o 3.', 400);
  const doc = {
    Clave: String(payload.supplierClave || '').trim(),
    NumeroCedulaEmisor: normalizeIdentification(payload.supplierIdentification).slice(0, 20),
    FechaEmisionDoc: xmlDateTimeCostaRica(payload.issuedAt),
    Mensaje: messageCode,
  };
  if (!/^[0-9A-Za-z]{50}$/.test(doc.Clave)) throw httpError('La clave del comprobante recibido no tiene 50 caracteres.', 400);
  const detail = String(payload.detail || '').trim();
  if (detail) doc.DetalleMensaje = detail.slice(0, 160);
  if ((messageCode === 2 || messageCode === 3) && detail.length < 3) {
    throw httpError('La aceptación parcial y el rechazo necesitan un detalle.', 400);
  }
  if (messageCode !== 3 && Number(payload.totalTax) > 0) {
    doc.MontoTotalImpuesto = money(payload.totalTax);
    const activity = activityCode(payload.activityCode);
    if (activity) doc.CodigoActividad = activity;
    if (payload.taxCondition) doc.CondicionImpuesto = pad2(payload.taxCondition);
    if (payload.creditableTax != null) doc.MontoTotalImpuestoAcreditar = money(payload.creditableTax);
    if (payload.expenseTax != null) doc.MontoTotalDeGastoAplicable = money(payload.expenseTax);
  }
  doc.TotalFactura = money(payload.invoiceTotal);
  const receiverId = digitsOnly(payload.receiverIdentification);
  if (!/^\d{9,12}$/.test(receiverId)) {
    throw httpError('La cédula del receptor en el mensaje debe tener entre 9 y 12 dígitos.', 400);
  }
  doc.NumeroCedulaReceptor = receiverId;
  doc.NumeroConsecutivoReceptor = payload.consecutive;
  const builder = new XMLBuilder({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    format: false,
    suppressEmptyNode: true,
  });
  const xml = builder.build({
    MensajeReceptor: {
      '@_xmlns': MESSAGE_NS,
      '@_xmlns:ds': 'http://www.w3.org/2000/09/xmldsig#',
      '@_xmlns:xsd': 'http://www.w3.org/2001/XMLSchema',
      '@_xmlns:xsi': 'http://www.w3.org/2001/XMLSchema-instance',
      ...doc,
    },
  });
  return `<?xml version="1.0" encoding="UTF-8"?>${xml}`;
}

module.exports = {
  activityCode,
  haciendaUnit,
  computeLine,
  buildComprobanteXml,
  buildMensajeReceptorXml,
  money,
  round5,
};
