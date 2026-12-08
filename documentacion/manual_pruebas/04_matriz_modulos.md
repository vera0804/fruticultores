# Matriz de módulos

Estado de implementación según el código y el menú. **Verificado en ejecución** queda vacío a propósito: este documento no da por probada ninguna función.

Leyenda:

- Implementado: hay pantalla y servicio que la respalda.
- No verificado: nadie ejecutó el caso al escribir esta documentación.
- Incompleto o no disponible: el código existe, pero el menú no lo abre, o la función no termina el proceso de negocio.

| Módulo | Qué hace | Depende de | Alimenta | Pruebas | Estado |
| --- | --- | --- | --- | --- | --- |
| Acceso | Correo, clave, licencia, términos, olvido de clave | Usuario y licencia | Toda la sesión | PR-001 a PR-003 | Implementado, no verificado |
| Empresa | Ficha de la asociación | Sesión | Documentos y pantalla de empresa | PR-004 | Implementado, no verificado |
| Usuarios | Alta de administradores según cupo del plan | Plan de la plataforma | Acceso | PR-005, PR-039 | Implementado, no verificado. El formulario solo ofrece el rol admin |
| Tipos de fruta | Catálogo de frutas | — | Recepción, inventario, selección, alistado | PR-006 | Implementado, no verificado |
| Calibres | Periodos, nombres y precio de liquidación | Tipo de fruta | Selección, alistado, liquidación | PR-006 | Implementado, no verificado |
| Productos y CABYS | Enlace del calibre con Hacienda | Calibre | Factura de venta y de compra | PR-025, PR-030 | Implementado, no verificado |
| Cámaras | Lugares de frío | — | Inventario | PR-016 | Implementado, no verificado |
| Afiliación | Monto por periodo y pago del asociado | Asociado | PDF y estadísticas de asociados | Manual, sección 3 | Implementado, no verificado. No tiene prueba numerada propia |
| Puestos | Catálogo de puestos | — | Trabajadores y recepción | PR-006, PR-012 | Implementado, no verificado |
| Trabajadores | Fijos y ocasionales | Puesto | Recepción, labores, planilla | PR-007, PR-032 | Implementado, no verificado. El tipo recolector es solo legado |
| Asociados y fincas | Quién entrega fruta y dónde | — | Recepción, estimación, compras | PR-008, PR-009 | Implementado, no verificado |
| Clientes | Compradores y tamaño de caja | — | Alistado y factura | PR-010, PR-026 | Implementado, no verificado. La merma por caja ya no está en la ficha |
| Recepción | Crea el lote y el neto sin clasificar | Fruta, asociado, responsable con el puesto | Inventario, selección | PR-011 a PR-013 | Implementado, no verificado |
| Selección | Avance sin clasificar; el recibo sí clasifica | Recepción | Inventario, alistado, compras, liquidación | PR-014, PR-015 | Implementado, no verificado |
| Inventario | Movimientos, recalificación, inventario físico | Lote recibido | Alistado y estadísticas | PR-016 a PR-018, PR-040 | Implementado, no verificado. Registrar lote fue quitado |
| Alistado | Pedido, FIFO, Hay menos, avance y cierre | Recibo de selección y cliente | Inventario, ventas, estadísticas | PR-019 a PR-022, PR-038 | Implementado, no verificado |
| Ventas | Tiquete interno con IVA 1 % | Alistado listo | Hacienda, estadísticas, marca de facturado | PR-023, PR-024, PR-029 | Implementado, no verificado |
| Hacienda ventas | Factura 01, tiquete 04, nota 02 y 03, consulta y reintento | Configuración STAG, CABYS, cliente | Inventario, solo si la nota de crédito lleva la casilla | PR-025 a PR-028 | Implementado en STAG, no verificado. Producción no está conectada |
| Compras | Factura de compra manual o desde selección, y mensaje receptor | Recibo o XML del asociado | Hacienda | PR-030 | Implementado en STAG, no verificado |
| Transporte | Unidades y guías | — | Impresión. No mueve inventario | PR-031 | Implementado, no verificado |
| Labores | Horas y labores | Trabajador | Planilla y cronograma interno | PR-032 | Implementado, no verificado |
| Planilla | Cálculo, aguinaldos y pagos | Trabajadores y labores | Estadísticas de dinero, si el reporte las toma | PR-032 | Implementado, no verificado. Los porcentajes no se reescribieron en el manual |
| Gastos | Gasto de la asociación, activar y desactivar | Categoría | Total del mes | PR-033 | Implementado, no verificado |
| Activos | Ficha y depreciación | Categoría | Contabilidad operativa de la ficha | PR-034 | Implementado, no verificado |
| Estimación | Periodos y kilos estimados | Asociado o finca | Estadísticas, pestaña Aguacate | PR-035 | Implementado, no verificado |
| Estadísticas de operación | Tablero, fruta, merma, asociados, ventas, dinero, aguacate | Los módulos anteriores | Lectura | PR-036, PR-037 | Implementado, no verificado |
| Inicio | Resumen | Datos operativos | Lectura | Manual, sección 17 | Implementado, no verificado |
| Plataforma | Clientes, planes, puestos globales, elegir organización | Superadministrador | La organización que se va a operar | — | Implementado, no verificado. Fuera del recorrido diario |
| Procesos automáticos | Licencia cada noche; reintento de Hacienda cada dos minutos | Servidor encendido | Sesiones y comprobantes en cola | — | Implementado, no verificado en este plan |

## Orden de dependencia de la fruta

Empresa y catálogos → asociado, cliente y trabajador de recepción → recepción → avance de selección → recibo → inventario → alistado → tiquete → factura de Hacienda → nota de crédito, con o sin regreso al inventario → estadísticas.

El inventario físico abierto bloquea mover, recalificar, clasificar, cerrar alistados y emitir el recibo de selección.
