# Incidencias y observaciones del análisis

Estas notas salen de leer el programa. No salen de una prueba en pantalla. Nada de esta lista fue marcado como falla de ejecución. Cuando usted corra el plan, pase aquí lo que no coincida, con el identificador de la prueba.

## 1. Pantallas retiradas

Se quitaron del programa las estadísticas de producción, costos, mano de obra, agroinsumos, rentabilidad y resumen, y también los gastos por lote y los gastos generales. El menú de Estadísticas queda en Tablero, Fruta, Merma, Asociados, Ventas, Dinero y Aguacate. El menú de Gastos queda en los gastos de la asociación.

Esas pantallas no se probaron porque ya no están. Los registros viejos, si existían en la base, no se borraron.

## 2. Facturación electrónica incompleta para producción

- Solo está conectado el ambiente de pruebas STAG.
- No se emiten exportación 09 ni recibo de pago 10.
- El armado del XML no incluye el nombre comercial del receptor.
- Un HTTP 202 solo significa que Hacienda recibió el archivo. El estado aceptado se confirma con Consultar.
- El reintento automático, cada dos minutos, depende de que el servidor esté encendido.
- La nota de crédito de la pantalla acredita el comprobante completo. El servicio sí acepta kilos por línea, pero el formulario no pide esos kilos. No se puede devolver media línea desde la pantalla.
- La casilla de volver al inventario está solo en la nota de crédito. La nota de débito no mueve fruta.
- Anular el tiquete interno no envía la nota de crédito aunque Hacienda ya haya aceptado.

## 3. Reglas que conviene no confundir al probar

- La merma de recepción es 0,50 kg por caja y se resta al entrar. No queda como fruta clasificada.
- La devolución anotada en la recepción queda en el recibo y no entra al inventario.
- El avance de selección no clasifica. El recibo sí.
- Un calibre sin al menos una caja en el recibo no aparece en el alistado, aunque el inventario lo muestre. También hace falta que el lote tenga recibo. La excepción es un calibre nacido por recalificación en un lote que ya tiene recibo.
- El avance de alistado reserva kilos para otros alistados y no baja la pantalla de Inventario. El inventario baja al finalizar.
- No hay merma del cliente. El neto del alistado es bruto menos 1,50 kg por caja. La columna vieja puede seguir en la base en alistados ya guardados; los nuevos se graban en cero.
- Hay menos es merma de los asociados. Se reparte entre los lotes del calibre según los kilos, no se carga toda al lote más antiguo.
- Editar o anular un alistado listo devuelve los kilos a cajas fuera de cámara, y solo si no está facturado.
- La nota de crédito con la casilla devuelve el neto entregado a cajas fuera de cámara. No devuelve la merma. No reabre el alistado ni el tiquete.
- El IVA del tiquete interno es 1 %. El IVA de Hacienda sale del CABYS.

## 4. Permisos

El alta de usuarios deja el rol fijo en administrador. No hay en pantalla un usuario de solo lectura para PR-039. Si esa prueba no tiene con quién hacerse, se marca No aplica.

Activos, gastos, planilla, estadísticas, compras y facturación electrónica exigen administrador. El superadministrador entra a la operación solo después de elegir la organización.

## 5. Procesos automáticos no cubiertos por un caso manual corto

- La revisión nocturna de licencias cierra sesiones de clientes vencidos. Para verlo haría falta una licencia de prueba ya vencida. No se fuerce contra la licencia real.
- El reintento de Hacienda no se dispara con un botón, aparte de Reintentar en el comprobante.

## 6. Qué no se pudo afirmar solo con leer el código

- Si el correo de «olvidé mi contraseña» sale de verdad: depende de la configuración del servidor de correo, que no se revisó encendida.
- Los porcentajes vigentes de CCSS, renta y aguinaldo: están en las reglas de planilla de la base. El manual pide compararlos con la pantalla, no los copia.
- La primera cuota de depreciación: depende del método guardado en la ficha del activo.
- Si en esta base ya hay periodo de calibres, cámara y puesto Recepción de Fruta. La prueba PR-006 lo comprueba antes de recibir.

## 7. Registro de lo que usted encuentre

| Fecha | Prueba | Qué pasó | Qué se esperaba | Gravedad |
| --- | --- | --- | --- | --- |
| | | | | |
