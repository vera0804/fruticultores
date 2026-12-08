# Plan de pruebas funcionales

Ejecute las pruebas en orden. Los datos exactos están en `03_datos_prueba.md`. El manual de cada pantalla está en `01_manual_usuario.md`.

Ninguna prueba de esta lista fue ejecutada al escribir el plan. El estado inicial de todas es **Pendiente**.

No borre datos que no lleven el prefijo PRUEBA. Si un paso dice que el programa debe rechazar la acción, el resultado esperado es el mensaje de error, no un registro nuevo.

---

**Identificador:** PR-001  
**Módulo:** Acceso  
**Objetivo:** Entrar con el administrador de la organización.  
**Requisitos previos:** Usuario administrador activo y licencia vigente.  
**Procedimiento:**  
1. Abra la pantalla de entrada.  
2. Escriba el correo y la contraseña del administrador.  
3. Confirme.  
**Datos de prueba:** Los de su usuario administrador. No los anote en este archivo.  
**Resultado esperado:** Abre el tablero o, si faltan los términos, la pantalla de términos.  
**Verificación:** El pie muestra la organización y el rol admin.  
**Resultado obtenido:**  
**Estado:** Pendiente  
**Observaciones:**

---

**Identificador:** PR-002  
**Módulo:** Acceso  
**Objetivo:** Rechazar una clave incorrecta.  
**Requisitos previos:** Ninguno.  
**Procedimiento:**  
1. En la entrada escriba el correo válido y la clave `clave-incorrecta`.  
2. Confirme.  
**Datos de prueba:** Correo del administrador y clave `clave-incorrecta`.  
**Resultado esperado:** No entra. Muestra un mensaje de error.  
**Verificación:** Sigue en la pantalla de entrada.  
**Resultado obtenido:**  
**Estado:** Pendiente  
**Observaciones:**

---

**Identificador:** PR-003  
**Módulo:** Acceso  
**Objetivo:** Aceptar los términos cuando el sistema los exija.  
**Requisitos previos:** PR-001, y que el administrador todavía no haya aceptado.  
**Procedimiento:**  
1. Lea la pantalla de términos.  
2. Acepte.  
**Datos de prueba:** No aplica.  
**Resultado esperado:** Entra al tablero.  
**Verificación:** Al volver a entrar no pide los términos otra vez.  
**Resultado obtenido:**  
**Estado:** Pendiente  
**Observaciones:** Si ya estaban aceptados, marque No aplica.

---

**Identificador:** PR-004  
**Módulo:** Empresa  
**Objetivo:** Guardar un teléfono de prueba y confirmar que persiste.  
**Requisitos previos:** PR-001.  
**Procedimiento:**  
1. Abra Empresa.  
2. Anote el teléfono actual en Observaciones.  
3. Cámbielo por el de prueba y pulse Guardar cambios.  
4. Salga y vuelva a entrar a Empresa.  
5. Restaure el teléfono original.  
**Datos de prueba:** Teléfono `88880001`.  
**Resultado esperado:** El valor guardado se ve al reabrir.  
**Verificación:** Después de restaurar, queda el teléfono de siempre.  
**Resultado obtenido:**  
**Estado:** Pendiente  
**Observaciones:** Teléfono original:

---

**Identificador:** PR-005  
**Módulo:** Usuarios  
**Objetivo:** Impedir un correo repetido.  
**Requisitos previos:** Administrador.  
**Procedimiento:**  
1. Configuración → Gestión de usuarios.  
2. Cree un usuario con el mismo correo del administrador.  
**Datos de prueba:** Correo ya usado.  
**Resultado esperado:** El programa rechaza el duplicado y no crea otro usuario.  
**Verificación:** La lista no tiene dos filas con ese correo.  
**Resultado obtenido:**  
**Estado:** Pendiente  
**Observaciones:**

---

**Identificador:** PR-006  
**Módulo:** Catálogos  
**Objetivo:** Confirmar fruta, calibres del periodo, cámara y puesto de recepción.  
**Requisitos previos:** PR-001.  
**Procedimiento:**  
1. Abra Tipos de fruta y confirme Aguacate activo. Si no existe, créelo.  
2. Abra calibres y confirme un periodo que cubra la fecha de la prueba, con Supremo, Extra y Primera.  
3. Abra Cámaras de frío y confirme Cámara 1, o créela.  
4. Abra Posiciones de trabajo y confirme el puesto Recepción de Fruta.  
**Datos de prueba:** Ver `03_datos_prueba.md`, sección Catálogos.  
**Resultado esperado:** Los cuatro catálogos quedan utilizables.  
**Verificación:** Cada lista muestra el registro activo.  
**Resultado obtenido:**  
**Estado:** Pendiente  
**Observaciones:**

---

**Identificador:** PR-007  
**Módulo:** Trabajadores  
**Objetivo:** Crear la responsable de recepción.  
**Requisitos previos:** PR-006.  
**Procedimiento:**  
1. Trabajadores → crear.  
2. Tipo ocasional, puesto Recepción de Fruta.  
3. Guarde y vuelva a abrir la ficha.  
**Datos de prueba:** ANA JIMENEZ PRUEBA. Identificación `1-0901-0001`.  
**Resultado esperado:** Queda activa con ese puesto.  
**Verificación:** La lista la muestra y la recepción la ofrece como responsable.  
**Resultado obtenido:**  
**Estado:** Pendiente  
**Observaciones:**

---

**Identificador:** PR-008  
**Módulo:** Asociados  
**Objetivo:** Crear el asociado y su finca.  
**Requisitos previos:** PR-001.  
**Procedimiento:**  
1. Asociados → Nuevo asociado.  
2. Complete nombre, identificación y la finca.  
3. Guarde.  
4. Búsquelo en la lista.  
**Datos de prueba:** CARLOS MENDEZ SOLANO PRUEBA, identificación `1-0901-0002`, finca Finca El Roble PRUEBA.  
**Resultado esperado:** El nombre se guarda en mayúsculas.  
**Verificación:** Al abrir la ficha, el nombre está en mayúsculas y la finca aparece.  
**Resultado obtenido:**  
**Estado:** Pendiente  
**Observaciones:**

---

**Identificador:** PR-009  
**Módulo:** Asociados  
**Objetivo:** Impedir usar un asociado inactivo en una recepción.  
**Requisitos previos:** PR-008.  
**Procedimiento:**  
1. Inactive el asociado de prueba.  
2. Intente una recepción con ese asociado.  
3. Actívelo de nuevo antes de seguir.  
**Datos de prueba:** El asociado de PR-008.  
**Resultado esperado:** La recepción no se guarda con el asociado inactivo.  
**Verificación:** No nace un lote. El asociado queda activo al final.  
**Resultado obtenido:**  
**Estado:** Pendiente  
**Observaciones:**

---

**Identificador:** PR-010  
**Módulo:** Clientes  
**Objetivo:** Crear el cliente de cajas de 10 kg.  
**Requisitos previos:** PR-001.  
**Procedimiento:**  
1. Clientes → nuevo.  
2. Nombre, identificación, correo, provincia, cantón, distrito, señas y cajas de 10 kg.  
3. Deje vacía cualquier merma por caja: ese campo ya no debe aparecer.  
4. Guarde y vuelva a abrir.  
**Datos de prueba:** COMERCIAL DEL VALLE PRUEBA. Resto en `03_datos_prueba.md`.  
**Resultado esperado:** Ficha guardada, cajas de 10 kg, sin merma por caja.  
**Verificación:** La ficha reabierta muestra 10 kg y la dirección.  
**Resultado obtenido:**  
**Estado:** Pendiente  
**Observaciones:**

---

**Identificador:** PR-011  
**Módulo:** Recepción  
**Objetivo:** Recibir el lote de prueba y comprobar el neto.  
**Requisitos previos:** PR-006, PR-007, PR-008 activo.  
**Procedimiento:**  
1. Recepción de fruta → recibir.  
2. Fruta Aguacate, asociado de prueba, responsable ANA JIMENEZ PRUEBA.  
3. Fecha y hora de hoy, no futura.  
4. 20 cajas y peso bruto 460,00.  
5. Guarde.  
6. Abra Inventario.  
**Datos de prueba:** 20 cajas, 460,00 kg.  
**Resultado esperado:** Neto 420,00 kg sin clasificar. Merma de recepción 10,00 kg. Peso de cajas 30,00 kg.  
**Verificación:** Inventario muestra 420,00 kg sin clasificar en ese lote. El alistado todavía no ofrece Supremo ni Extra de ese lote.  
**Resultado obtenido:**  
**Estado:** Pendiente  
**Observaciones:** Número de lote:

---

**Identificador:** PR-012  
**Módulo:** Recepción  
**Objetivo:** Rechazar una fecha futura y un responsable sin el puesto.  
**Requisitos previos:** PR-007 y otro trabajador sin el puesto Recepción de Fruta.  
**Procedimiento:**  
1. Intente guardar con la fecha de mañana.  
2. Intente guardar con un responsable que no tenga el puesto.  
**Datos de prueba:** Fecha de mañana; trabajador LUIS CASTRO PRUEBA si ya existe, o cualquier otro puesto.  
**Resultado esperado:** Dos rechazos, sin lote nuevo.  
**Verificación:** La lista no aumenta.  
**Resultado obtenido:**  
**Estado:** Pendiente  
**Observaciones:**

---

**Identificador:** PR-013  
**Módulo:** Recepción  
**Objetivo:** Anotar una devolución al asociado que no entre al inventario.  
**Requisitos previos:** Puede ser una recepción distinta a PR-011, o anotar la devolución en otra recepción de 1 caja de prueba.  
**Procedimiento:**  
1. Reciba 1 caja y un bruto pequeño, por ejemplo 20,00 kg, con devolución 1 kilo y motivo Exceso.  
2. Revise el recibo y el inventario.  
**Datos de prueba:** 1 caja, bruto 20,00, devolución 1, motivo Exceso.  
**Resultado esperado:** El recibo muestra la devolución. El neto que entra se calcula con la caja y el bruto, no restando además esa devolución.  
**Verificación:** Inventario no tiene una línea llamada devolución.  
**Resultado obtenido:**  
**Estado:** Pendiente  
**Observaciones:** Neto calculado en pantalla:

---

**Identificador:** PR-014  
**Módulo:** Selección  
**Objetivo:** Guardar un avance sin clasificar el inventario.  
**Requisitos previos:** PR-011.  
**Procedimiento:**  
1. Abra el lote en Selección.  
2. Anote Supremo 250,00 kg y 16 cajas, Extra 170,00 kg y 4 cajas.  
3. Guarde el avance, sin emitir el recibo.  
4. Abra Inventario.  
**Datos de prueba:** Supremo 250,00 / 16 cajas; Extra 170,00 / 4 cajas.  
**Resultado esperado:** Inventario sigue mostrando 420,00 kg sin clasificar y el estado En selección.  
**Verificación:** No aparecen 250 kg de Supremo de este lote. Clasificar y Eliminar no se ofrecen.  
**Resultado obtenido:**  
**Estado:** Pendiente  
**Observaciones:**

---

**Identificador:** PR-015  
**Módulo:** Selección  
**Objetivo:** Emitir el recibo y clasificar.  
**Requisitos previos:** PR-014. La suma de calibres debe ser 420,00 kg.  
**Procedimiento:**  
1. Emita el recibo de selección.  
2. Abra Inventario y el alistado nuevo.  
**Datos de prueba:** Los de PR-014.  
**Resultado esperado:** Supremo 250,00 kg y Extra 170,00 kg disponibles. Sin clasificar de ese lote en cero.  
**Verificación:** El alistado ofrece esos calibres. El número de recibo queda en Selección.  
**Resultado obtenido:**  
**Estado:** Pendiente  
**Observaciones:** Número de recibo:

---

**Identificador:** PR-016  
**Módulo:** Inventario  
**Objetivo:** Mover 50 kg de Supremo a la cámara y devolverlos.  
**Requisitos previos:** PR-015 y Cámara 1 activa. Sin inventario físico abierto.  
**Procedimiento:**  
1. En el lote, Mover 50,00 kg de Supremo de cajas a Cámara 1.  
2. Ver distribución.  
3. Mueva esos 50,00 kg de vuelta a cajas.  
**Datos de prueba:** 50,00 kg.  
**Resultado esperado:** El total de Supremo sigue en 250,00 kg. Solo cambia el lugar.  
**Verificación:** Distribución antes, durante y después.  
**Resultado obtenido:**  
**Estado:** Pendiente  
**Observaciones:**

---

**Identificador:** PR-017  
**Módulo:** Inventario  
**Objetivo:** Recalificar 20 kg de Supremo a Primera.  
**Requisitos previos:** PR-015. Calibre Primera vigente en la fecha del lote.  
**Procedimiento:**  
1. Recalificación de inventario.  
2. Origen Supremo, destino Primera, 20,00 kg.  
3. Confirme.  
**Datos de prueba:** 20,00 kg.  
**Resultado esperado:** Supremo 230,00 kg y Primera 20,00 kg. El lote sigue sumando 420,00 kg. El recibo de selección no cambia sus kilos originales.  
**Verificación:** Inventario y el recibo abierto en Selección.  
**Resultado obtenido:**  
**Estado:** Pendiente  
**Observaciones:** Si prefiere no recalificar para el alistado siguiente, devuelva los 20,00 kg a Supremo antes de PR-019 y anótelo.

---

**Identificador:** PR-018  
**Módulo:** Inventario  
**Objetivo:** Rechazar el cierre de un inventario físico sin causa cuando hay menos.  
**Requisitos previos:** PR-015. Administrador.  
**Procedimiento:**  
1. Hacer inventario.  
2. En un calibre anote menos kilos que el libro y deje la causa vacía.  
3. Intente cerrar.  
4. Cierre o abandone sin aplicar, para no alterar el lote, si la pantalla lo permite. Si ya aplicó, anote los kilos y no use este lote en las pruebas siguientes.  
**Datos de prueba:** Un kilo menos que el libro, sin causa.  
**Resultado esperado:** No cierra sin causa Merma u Otra. Otra exige un detalle de al menos 3 caracteres.  
**Verificación:** El inventario del lote no cambia si el cierre fue rechazado.  
**Resultado obtenido:**  
**Estado:** Pendiente  
**Observaciones:**

---

**Identificador:** PR-019  
**Módulo:** Alistado  
**Objetivo:** Finalizar una salida que cuadra.  
**Requisitos previos:** PR-010 y PR-015. Supremo disponible de al menos 100,00 kg. Si hizo PR-017, use el saldo real.  
**Procedimiento:**  
1. Nuevo alistado, cliente COMERCIAL DEL VALLE PRUEBA.  
2. Calibre Supremo, neto solicitado 100,00, cajas 10, bruto 115,00.  
3. En inventario, Supremo, a alistar 100,00.  
4. Finalizar alistado.  
**Datos de prueba:** 10 cajas, bruto 115,00, alistar 100,00.  
**Resultado esperado:** Peso de cajas 15,00. Neto 100,00. Contra el pedido: Alcanza. Estado Listo. Se ofrece la etiqueta.  
**Verificación:** Inventario baja 100,00 kg de Supremo. Esos kilos ya no se pueden alistar. El alistado no muestra columna Merma del cliente.  
**Resultado obtenido:**  
**Estado:** Pendiente  
**Observaciones:** Número de alistado:

---

**Identificador:** PR-020  
**Módulo:** Alistado  
**Objetivo:** Impedir finalizar si los kilos no cuadran con el bruto.  
**Requisitos previos:** Cliente y fruta disponible.  
**Procedimiento:**  
1. Nuevo alistado.  
2. Cajas 10, bruto 115,00, pero a alistar 90,00.  
3. Observe el botón Finalizar.  
**Datos de prueba:** Alistar 90,00 contra neto 100,00.  
**Resultado esperado:** Finalizar no se habilita. Guardar avance sí.  
**Verificación:** Si guarda el avance, queda en la lista como Avance y se puede anular. Anúlelo para no reservar kilos.  
**Resultado obtenido:**  
**Estado:** Pendiente  
**Observaciones:**

---

**Identificador:** PR-021  
**Módulo:** Alistado  
**Objetivo:** Comprobar que el avance reserva y no baja Inventario.  
**Requisitos previos:** Fruta disponible.  
**Procedimiento:**  
1. Guarde un avance con 10,00 kg de Extra.  
2. Mire Inventario: Extra no baja.  
3. Abra otro alistado: Disponible de Extra ya no incluye esos 10,00 kg.  
4. Anule el avance.  
**Datos de prueba:** 10,00 kg de Extra.  
**Resultado esperado:** Inventario igual. El segundo alistado reserva. Al anular, los 10,00 kg vuelven a estar disponibles.  
**Verificación:** Anote Disponible antes, durante y después.  
**Resultado obtenido:**  
**Estado:** Pendiente  
**Observaciones:**

---

**Identificador:** PR-022  
**Módulo:** Alistado  
**Objetivo:** Hay menos reparte la merma y la saca al finalizar.  
**Requisitos previos:** Un calibre con un solo lote de prueba, para que la cuenta sea directa. Si hay varios lotes, la merma se reparte por kilos.  
**Procedimiento:**  
1. Anote los kilos disponibles.  
2. Marque Hay menos e indique 3,00 kg menos de lo disponible.  
3. Aliste solo una parte del saldo que queda y finalice con el bruto que corresponda: neto = kilos alistados, bruto = neto + 1,50 × cajas.  
**Datos de prueba:** Ejemplo si hay 150,00 kg: hay 147,00; merma 3,00; alistar 100,00; 10 cajas; bruto 115,00.  
**Resultado esperado:** Al finalizar quedan disponibles los kilos no alistados. Los 3,00 kg no se pueden volver a alistar.  
**Verificación:** Inventario y la línea del alistado cerrado, que indica la merma por menos existencia.  
**Resultado obtenido:**  
**Estado:** Pendiente  
**Observaciones:**

---

**Identificador:** PR-023  
**Módulo:** Ventas  
**Objetivo:** Emitir el tiquete interno del 1 %.  
**Requisitos previos:** PR-019.  
**Procedimiento:**  
1. Ventas → Nuevo tiquete.  
2. Elija el alistado listo.  
3. Precio 1 500 por kilo.  
4. Emitir tiquete.  
**Datos de prueba:** 100,00 kg × 1 500.  
**Resultado esperado:** Venta 150 000,00. IVA 1 500,00. Total 151 500,00. El alistado pasa a facturado.  
**Verificación:** En Alistado el estado dice Listo · Facturado y no están Editar ni Anular.  
**Resultado obtenido:**  
**Estado:** Pendiente  
**Observaciones:** Número de tiquete:

---

**Identificador:** PR-024  
**Módulo:** Ventas  
**Objetivo:** Impedir un segundo tiquete del mismo alistado.  
**Requisitos previos:** PR-023.  
**Procedimiento:**  
1. Nuevo tiquete.  
2. Busque el alistado ya facturado.  
**Datos de prueba:** El alistado de PR-019.  
**Resultado esperado:** No aparece entre los alistados listos sin tiquete.  
**Verificación:** La lista de alistados disponibles no lo incluye.  
**Resultado obtenido:**  
**Estado:** Pendiente  
**Observaciones:**

---

**Identificador:** PR-025  
**Módulo:** Hacienda  
**Objetivo:** Emitir la factura 01 en STAG, o anotar el bloqueo.  
**Requisitos previos:** PR-023. Facturación electrónica configurada. Cliente con identificación, correo y dirección. Producto con CABYS de venta.  
**Procedimiento:**  
1. Abra el tiquete.  
2. Tipo Factura.  
3. Condición y medio de pago.  
4. Emitir en STAG.  
5. Consultar hasta Aceptado o Rechazado.  
**Datos de prueba:** Los del cliente de PR-010.  
**Resultado esperado:** Si la configuración está completa, se crea la clave y el estado deja de ser «en cola». Si falta configuración, el mensaje pide configurarla y no hay clave.  
**Verificación:** XML descargable cuando el comprobante existe. El IVA del XML es el del CABYS, no necesariamente el 1 % del tiquete.  
**Resultado obtenido:**  
**Estado:** Pendiente  
**Observaciones:** Si no hay certificado STAG, marque No aplica y explique.

---

**Identificador:** PR-026  
**Módulo:** Hacienda  
**Objetivo:** Bloquear la factura si el cliente no tiene correo.  
**Requisitos previos:** Un cliente sin correo y un alistado listo sin tiquete, o el mismo flujo con un cliente incompleto.  
**Procedimiento:**  
1. Cree CLIENTE SIN CORREO PRUEBA, sin correo ni dirección, cajas de 10 kg.  
2. Haga un alistado mínimo y su tiquete.  
3. En Hacienda deje Factura.  
**Datos de prueba:** Nombre CLIENTE SIN CORREO PRUEBA.  
**Resultado esperado:** Emitir factura queda deshabilitado y se listan los datos que faltan. El tiquete electrónico 04 sí se puede intentar.  
**Verificación:** El botón y el texto rojo o la lista de pendientes.  
**Resultado obtenido:**  
**Estado:** Pendiente  
**Observaciones:**

---

**Identificador:** PR-027  
**Módulo:** Hacienda y inventario  
**Objetivo:** Nota de crédito que devuelve la fruta.  
**Requisitos previos:** PR-025 aceptado. Anote los kilos de Supremo en cajas antes de la nota.  
**Procedimiento:**  
1. En el comprobante aceptado pulse Nota.  
2. Crédito 03, código 06, razón `Devolucion de la prueba PR-027`.  
3. Marque La fruta vuelve al inventario.  
4. Emita.  
5. Abra Inventario.  
**Datos de prueba:** Razón de 3 a 180 caracteres.  
**Resultado esperado:** El comprobante dice que la fruta volvió al inventario. Los kilos netos entregados de esa venta regresan como cajas fuera de cámara. La merma de Hay menos no regresa.  
**Verificación:** Disponible de Supremo sube exactamente los kilos netos del tiquete. El alistado sigue facturado.  
**Resultado obtenido:**  
**Estado:** Pendiente  
**Observaciones:** Kilos antes:  Kilos después:

---

**Identificador:** PR-028  
**Módulo:** Hacienda y inventario  
**Objetivo:** Una segunda nota no devuelve otra vez los mismos kilos.  
**Requisitos previos:** PR-027.  
**Procedimiento:**  
1. Emita otra nota de crédito del mismo comprobante con la casilla marcada.  
**Datos de prueba:** Razón `Segunda devolucion PR-028`.  
**Resultado esperado:** El programa rechaza la devolución porque esa fruta ya volvió. El inventario no sube de nuevo.  
**Verificación:** El mensaje y el saldo de Inventario.  
**Resultado obtenido:**  
**Estado:** Pendiente  
**Observaciones:**

---

**Identificador:** PR-029  
**Módulo:** Ventas  
**Objetivo:** Anular un tiquete no deja la fruta en inventario por sí solo.  
**Requisitos previos:** Un tiquete de prueba distinto, sin nota de crédito, o marque No aplica si solo existe el de PR-023 y ya devolvió la fruta.  
**Procedimiento:**  
1. Anote el inventario.  
2. Anule el tiquete.  
3. Vuelva a mirar el inventario y el alistado.  
**Datos de prueba:** El tiquete elegido.  
**Resultado esperado:** El alistado queda sin venta. Los kilos no se mueven por la anulación. El mensaje advierte que esto no envía nota de crédito.  
**Verificación:** Saldos iguales antes y después. El alistado ya no dice Facturado.  
**Resultado obtenido:**  
**Estado:** Pendiente  
**Observaciones:**

---

**Identificador:** PR-030  
**Módulo:** Compras  
**Objetivo:** Preparar la factura de compra desde el recibo de selección, sin emitir si faltan datos.  
**Requisitos previos:** PR-015. Asociado con o sin correo.  
**Procedimiento:**  
1. Compras → Factura de compra → Desde selección.  
2. Elija el recibo del lote de prueba.  
3. Deje vacío el barrio y pulse emitir.  
4. Complete barrio, actividad `0122.9` y código comercial, pero no emita si no hay certificado.  
**Datos de prueba:** Barrio `Llano Bonito Centro`, actividad `0122.9`.  
**Resultado esperado:** Sin barrio, o con barrio fuera de 5 a 50 caracteres, no emite. Con los tres datos, el botón se habilita si cada línea tiene CABYS de compra.  
**Verificación:** El mensaje o el botón.  
**Resultado obtenido:**  
**Estado:** Pendiente  
**Observaciones:**

---

**Identificador:** PR-031  
**Módulo:** Transporte  
**Objetivo:** Crear unidad y guía, y anular la guía.  
**Requisitos previos:** Administrador.  
**Procedimiento:**  
1. Nueva unidad, placa `PRB001`, alias `Camion prueba`.  
2. Nueva guía usando esa unidad.  
3. Guarde, imprima la vista y anule la guía.  
**Datos de prueba:** Placa `PRB001`.  
**Resultado esperado:** La guía queda anulada. El inventario no cambia.  
**Verificación:** Lista de guías y un calibre cualquiera del inventario.  
**Resultado obtenido:**  
**Estado:** Pendiente  
**Observaciones:**

---

**Identificador:** PR-032  
**Módulo:** Labores y planilla  
**Objetivo:** Registrar 8 horas de un ocasional y verlas en el cálculo.  
**Requisitos previos:** LUIS CASTRO PRUEBA, tipo ocasional, y un tipo de labor.  
**Procedimiento:**  
1. Registro de labores → Nueva labor, 8 horas en la fecha de hoy.  
2. Planilla → Cálculo de planilla, periodo que cubra hoy.  
3. Calcule, sin registrar el pago si el periodo ya tiene planilla real. Si el periodo está en uso, no guarde y marque No aplica.  
**Datos de prueba:** 8 horas.  
**Resultado esperado:** La hora del ocasional aparece en el cálculo. El monto sigue la tarifa guardada en el trabajador o en la labor.  
**Verificación:** Compare horas de la pantalla con 8. Anote la tarifa y el monto que muestre el sistema.  
**Resultado obtenido:**  
**Estado:** Pendiente  
**Observaciones:** Tarifa vista:  Monto visto:

---

**Identificador:** PR-033  
**Módulo:** Gastos  
**Objetivo:** Registrar un gasto y dejarlo fuera del total.  
**Requisitos previos:** Una categoría de gasto.  
**Procedimiento:**  
1. Gastos → Registrar gasto, 2 500 colones, hoy, detalle `Gasto PRUEBA`.  
2. Confirme que suma en el mes.  
3. Desactívelo.  
4. Confirme que deja de sumar.  
**Datos de prueba:** 2 500,00.  
**Resultado esperado:** Activo suma. Inactivo no suma. El registro sigue en la lista.  
**Verificación:** Total del mes antes y después.  
**Resultado obtenido:**  
**Estado:** Pendiente  
**Observaciones:**

---

**Identificador:** PR-034  
**Módulo:** Activos  
**Objetivo:** Crear un activo de prueba y abrir su depreciación.  
**Requisitos previos:** Categoría de activo.  
**Procedimiento:**  
1. Activos → nuevo.  
2. Nombre `Balanza PRUEBA`, costo 120 000, vida útil la que pida la ficha.  
3. Guarde y abra depreciación.  
**Datos de prueba:** Costo 120 000,00.  
**Resultado esperado:** La ficha guarda el costo. La depreciación muestra cuotas coherentes con el método de la pantalla.  
**Verificación:** Costo en la ficha igual al digitado. Anote la primera cuota.  
**Resultado obtenido:**  
**Estado:** Pendiente  
**Observaciones:** Primera cuota:

---

**Identificador:** PR-035  
**Módulo:** Estimación  
**Objetivo:** Crear un periodo y cargar 1 000 kg del asociado de prueba.  
**Requisitos previos:** PR-008.  
**Procedimiento:**  
1. Estimación de cosecha → + Nuevo período.  
2. Cargue 1 000,00 kg para CARLOS MENDEZ SOLANO PRUEBA.  
3. Guarde.  
**Datos de prueba:** 1 000,00 kg.  
**Resultado esperado:** El periodo lista al asociado con 1 000,00 kg.  
**Verificación:** Reabra el periodo.  
**Resultado obtenido:**  
**Estado:** Pendiente  
**Observaciones:**

---

**Identificador:** PR-036  
**Módulo:** Estadísticas  
**Objetivo:** Ver la merma del lote de prueba.  
**Requisitos previos:** PR-011 y, si se hizo, PR-022.  
**Procedimiento:**  
1. Estadísticas → Merma.  
2. Filtre el mes de la recepción.  
3. Busque el lote de PR-011.  
**Datos de prueba:** Merma esperada del lote 10,00 kg. Merma real igual a los kilos de Hay menos de ese lote, más la merma de un inventario físico si se cerró con causa Merma.  
**Resultado esperado:** Esperada 10,00 en ese lote. Real según lo declarado. Esperada menos real = 10,00 − real. No hay columna de proyección del cliente.  
**Verificación:** La fila del lote y las tres tarjetas. Si hay más lotes del mes, sume solo el de prueba en Observaciones.  
**Resultado obtenido:**  
**Estado:** Pendiente  
**Observaciones:**

---

**Identificador:** PR-037  
**Módulo:** Estadísticas  
**Objetivo:** Ver la venta en las pestañas Ventas y Dinero.  
**Requisitos previos:** PR-023 no anulado.  
**Procedimiento:**  
1. Pestaña Ventas, periodo del tiquete.  
2. Pestaña Dinero.  
**Datos de prueba:** 100,00 kg y 151 500,00 de total con IVA interno.  
**Resultado esperado:** El cliente y los kilos aparecen. El cobro refleja si el tiquete quedó pendiente o pagado.  
**Verificación:** Compare con el tiquete impreso.  
**Resultado obtenido:**  
**Estado:** Pendiente  
**Observaciones:**

---

**Identificador:** PR-038  
**Módulo:** Alistado  
**Objetivo:** Editar un alistado listo que no está facturado devuelve los kilos a cajas.  
**Requisitos previos:** Un alistado listo sin tiquete. No use el de PR-023.  
**Procedimiento:**  
1. Anote el inventario.  
2. Pulse Editar.  
3. Confirme el mensaje de que los kilos vuelven a cajas fuera de cámara.  
**Datos de prueba:** El alistado de prueba no facturado.  
**Resultado esperado:** El alistado vuelve a poder corregirse. Los kilos regresan fuera de cámara, no a la cámara de donde salieron.  
**Verificación:** Distribución del lote.  
**Resultado obtenido:**  
**Estado:** Pendiente  
**Observaciones:**

---

**Identificador:** PR-039  
**Módulo:** Permisos  
**Objetivo:** Un usuario que no sea administrador no escribe, si existe alguno.  
**Requisitos previos:** Solo si en la base hay un usuario que no sea admin. El formulario actual no crea otro rol.  
**Procedimiento:**  
1. Entre con ese usuario.  
2. Intente guardar un cliente.  
**Datos de prueba:** No aplica si solo existen administradores.  
**Resultado esperado:** La escritura responde que el rol no tiene permiso.  
**Verificación:** No nace el cliente.  
**Resultado obtenido:**  
**Estado:** Pendiente  
**Observaciones:** Si no hay otro rol, marque No aplica.

---

**Identificador:** PR-040  
**Módulo:** Integridad  
**Objetivo:** El lote de prueba sigue cuadrando al cerrar el recorrido.  
**Requisitos previos:** PR-011 al PR-028, o hasta donde se haya llegado.  
**Procedimiento:**  
1. Abra la distribución del lote.  
2. Sume sin clasificar, cajas, cámaras, entregado y merma.  
**Datos de prueba:** El peso sin la merma prevista, 430,00 kg, más cualquier ganancia de pesaje si el neto alistado superó el libro. En el ejemplo feliz, sin ganancia, la suma sigue en 430,00 kg. El pago al asociado sigue en 420,00 kg.  
**Resultado esperado:** La suma es igual al peso de la fruta en inventario, sin la merma prevista del pago.  
**Verificación:** Escriba cada lugar y la suma.  
**Resultado obtenido:**  
**Estado:** Pendiente  
**Observaciones:**
