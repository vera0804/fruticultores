# Facturación electrónica v4.4 — pendiente para emitir en STAG

El módulo emite solo al ambiente de pruebas. Producción no está conectada.

Antes de la primera emisión hacen falta, y el sistema no los inventa:

- Usuario y clave ATV del ambiente STAG.
- Certificado `.p12` y su PIN. Si está vencido, no se asigna consecutivo.
- `FE_SECRET_KEY` en el servidor: 32 bytes en base64, distinta de la cadena de conexión. Cifra el certificado, el PIN y la clave ATV.
- Código de actividad económica de 6 caracteres, por ejemplo `4620.0`.
- Sucursal de 3 dígitos y terminal de 5.

`ProveedorSistemas` sale de la cédula fija del proveedor. El administrador de la organización no la ve. Solo el superadministrador puede verla y cambiarla.
- CABYS en cada producto, con alcance de impuesto ventas, compras o ambos. La tarifa del XML es la del catálogo de ese CABYS.
- En el cliente que pida factura 01: identificación, correo, provincia, cantón, distrito y otras señas.

La política de firma queda configurable con `FE_SIGNATURE_POLICY_URL`, `FE_SIGNATURE_POLICY_DIGEST` y `FE_SIGNATURE_POLICY_HASH`. Mientras Hacienda no publique el PDF v4.4, el valor inicial es la política v4.3 que STAG ha aceptado. Hay que confirmarla con una emisión de prueba.

El kilogramo del producto se envía con el código `Kg` del XSD v4.4.

Un HTTP 202 solo indica que Hacienda recibió el archivo. El estado aceptado o rechazado sale de la consulta. Si falla la red, se reintenta la misma clave.

Exportación 09 y recibo de pago 10 no se emiten en esta etapa. El XSD sí permite referenciarlos.
