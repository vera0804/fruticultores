# Manual de usuario

Asociación de Fruticultores de Llano Bonito. Este manual describe el sistema tal como está en el programa hoy. No se ejecutaron las pruebas contra datos reales. Cada resultado indicado es el que el programa debe producir según sus reglas. Al probar, anote lo que vea en `02_plan_pruebas.md`.

Use registros con el prefijo **PRUEBA**. No borre recepciones, ventas ni planillas que ya estén en uso.

## Cómo está armado el programa

Después de entrar, el menú de la izquierda abre los módulos. Algunos salen del tablero y abren otra dirección:

| Menú | Qué abre |
| --- | --- |
| Inicio | Resumen del día |
| Empresa | Datos de la asociación |
| Asociados | Personas o empresas que entregan fruta, y sus fincas |
| Clientes | Quienes compran la fruta |
| Estimación de cosecha | Periodos y kilos estimados |
| Inventario | Fruta clasificada, cámaras, recalificación e inventario físico |
| Recepción de fruta | Entrada del lote |
| Selección de fruta | Clasificación por calibre y recibo |
| Alistado de fruta | Preparación del pedido |
| Ventas | Tiquete interno y comprobante de Hacienda |
| Compras | Factura electrónica de compra y mensaje receptor |
| Unidades de transporte | Camiones y guías |
| Trabajadores | Personal |
| Registro de labores | Horas y labores |
| Activos | Activos fijos y depreciación. Solo administrador |
| Gastos | Gastos de la asociación. Solo administrador |
| Planilla | Cálculo, aguinaldos y pagos. Solo administrador |
| Estadísticas | Tablero de la operación de fruta. Solo administrador |
| Configuración | Catálogos, usuarios, contraseña y Hacienda |

## Quién puede hacer qué

- **Administrador.** Opera la asociación. La primera vez debe aceptar los términos. Puede crear, editar y anular.
- **Superadministrador.** Es personal de la plataforma. Primero elige la organización. Dentro de ella trabaja como administrador. También administra clientes de la plataforma, planes y puestos globales.
- El formulario de usuarios solo crea el rol **admin**. No hay en pantalla un rol de solo consulta. Si en la base existiera otro rol, el programa le negaría la escritura.

La licencia vencida impide entrar y muestra «Licencia vencida». Un proceso automático revisa el vencimiento cada noche. Otro proceso reintenta cada dos minutos los comprobantes de Hacienda que quedaron sin respuesta.

## Orden para empezar

1. Entrar y aceptar términos.
2. Revisar Empresa.
3. Configurar tipos de fruta, calibres, productos, cámaras, puestos, trabajadores, monto de afiliación y, si va a facturar, Hacienda.
4. Registrar asociados y clientes.
5. Recibir, seleccionar, revisar inventario, alistar, vender.
6. El resto (transporte, labores, planilla, gastos, activos, estimación, estadísticas) puede probarse cuando existan esos datos.

## 1. Primer ingreso

1. Abra la dirección del sistema. La pantalla pide correo y contraseña.
2. Pulse entrar. Si los datos están bien, abre el tablero. Si es administrador y faltan los términos, abre primero **Términos**.
3. Si olvidó la contraseña, use el enlace de la pantalla de entrada. Llega un correo con el enlace de cambio. Esa prueba depende de que el correo esté configurado en el servidor.
4. Para cambiarla ya dentro: **Configuración → Cambiar contraseña**.

Compruebe que el pie de la sesión muestra la organización y el rol.

Errores que debe ver: correo o clave incorrectos; licencia vencida; términos sin aceptar.

## 2. Empresa

Menú **Empresa**. Ahí está la ficha de la asociación, no las fincas de los asociados.

Revise nombre, identificación, teléfono, dirección, el correo de la empresa y el correo de facturación electrónica. Los dos correos pueden ser el mismo: use **Usar el mismo correo**. Guarde con **Guardar cambios**. Vuelva a abrir la pantalla y confirme que los datos siguen.

El correo de facturación electrónica es el que sale en los comprobantes. La configuración de Hacienda sigue en su propia pantalla y usa ese mismo correo.

## 3. Configuración

### Gestión de usuarios

**Configuración → Gestión de usuarios.** Solo administrador.

Cree un usuario de prueba con un correo que no exista. El cupo depende del plan. El correo no puede repetirse. Anote el resultado del cupo «activos / máximo».

### Tipos de fruta

**Configuración → Tipos de fruta.**

Sirve para decir qué fruta se recibe. Obligatorio: nombre. Puede activarse o inactivarse. Recepción, inventario, selección y alistado dependen de una fruta activa.

Ejemplo: si ya existe Aguacate, úselo. No cree un duplicado solo para probar, salvo que quiera ver el rechazo de un nombre repetido.

### Calibres

**Configuración → Definir categorías o calibres del aguacate.**

Los calibres viven por periodo de fechas. Un mismo nombre en otro periodo es otro calibre. La recepción usa el calibre vigente en la fecha del lote. La recalificación busca el calibre del mismo nombre vigente ese día.

Registre, si el periodo de prueba no los tiene:

- Supremo
- Extra
- Primera

Cada uno con precio por kilo de liquidación al asociado. Ejemplo: Supremo 1 000, Extra 900, Primera 700. El precio de venta al cliente se digita en el tiquete y puede ser otro.

Error que debe evitar: recibir o seleccionar en una fecha fuera de todo periodo. No habrá calibres.

### Productos

**Configuración → Productos.**

Cada calibre se enlaza a un producto. El producto lleva código, unidad en kilogramos y, para Hacienda, CABYS de 13 dígitos y alcance de impuesto: ventas, compras o ambos.

Sin CABYS de venta no sale la factura al cliente. Sin CABYS de compra no sale la factura de compra desde selección.

Ejemplo de prueba, solo si el producto aún no tiene CABYS: use el código que ya tenga el calibre y complete el CABYS que la asociación use para aguacate. No invente un CABYS si no lo tiene a mano: la prueba de Hacienda queda pendiente y así se anota.

### Cámaras de frío

**Configuración → Cámaras de frío.**

Nombre de la cámara. El inventario mueve fruta entre «cajas fuera de cámara» y una cámara activa.

Ejemplo: Cámara 1.

### Monto de afiliación

**Configuración → Monto de afiliación.**

Periodo con monto y fecha de inicio. El cierre puede quedar vacío si sigue vigente. Al pagar la afiliación de un asociado se usa el periodo que cubre la fecha.

Ejemplo: 5 000 colones, inicio el primer día del mes de la prueba.

### Posiciones de trabajo

**Configuración → Posiciones de trabajo.**

El responsable de una recepción tiene que ser un trabajador activo con el puesto **Recepción de Fruta**. Si ese puesto no existe, créelo con ese nombre exacto antes de recibir.

### Categorías de gastos y de activos

**Configuración → Categorías de gastos** y **Categorías de activos.** Abren pantallas propias. El nombre es obligatorio. Gastos y activos no dejan registrar sin categoría.

### Facturación electrónica

**Configuración → Facturación electrónica.**

El programa emite solo al ambiente de pruebas de Hacienda (STAG). Producción no está conectada. Antes de emitir hacen falta, y el programa no los inventa:

- Usuario y clave ATV de STAG.
- Certificado .p12 y PIN. Si está vencido, no asigna consecutivo.
- Actividad económica de 6 caracteres.
- Sucursal de 3 dígitos y terminal de 5.

La cédula del proveedor de sistemas la fija el programa. El administrador de la asociación no la ve ni la cambia. Solo el superadministrador la ve en esta pantalla.

Hay un botón para probar el token. Si falta la configuración, Ventas muestra: «Configure la facturación electrónica antes de emitir.»

Exportación (09) y recibo de pago (10) no se emiten.

## 4. Asociados

Menú **Asociados → Nuevo asociado.**

Obligatorio en la práctica: nombre e identificación. El nombre se guarda en mayúsculas. Puede ser jurídico. La actividad económica es opcional y puede quedar vacía. Si se indica, se busca por código o por nombre en el catálogo de Hacienda. El código elegido, por ejemplo `0122.9`, es el que usa la factura electrónica de compra. Las fincas se agregan ahí: nombre, ubicación y área si la conoce.

Ejemplo en `03_datos_prueba.md`: CARLOS MENDEZ SOLANO y Finca El Roble.

Acciones: Guardar, Editar, Inactivar y Activar. Un asociado inactivo no debe poder usarse en una recepción nueva.

En la ficha está la afiliación. Puede registrar el pago del periodo y sacar el PDF. El pago no es la recepción.

Error: identificación repetida; pago sin un monto de afiliación vigente.

## 5. Clientes

Menú **Clientes.**

Obligatorio: nombre. Se guarda en mayúsculas. Identificación, correo y dirección completos hacen falta solo si se emite factura electrónica 01.

Tamaño de caja, opcional:

- 10 kg: en el alistado cada caja se propone a 11,50 kg brutos (10 de fruta y 1,50 de la caja).
- 15 kg: 16,50 kg brutos.
- Vacío: venta a granel. El alistado pide cajas y peso bruto sin proponer llenado.

Ya no se pide merma por caja del cliente.

Ejemplo: COMERCIAL DEL VALLE, cajas de 10 kg, con identificación, correo y dirección de `03_datos_prueba.md` si va a probar la factura.

Crédito: días y montos máximos son opcionales. El tiquete puede ir de contado o crédito.

## 6. Trabajadores

Menú **Trabajadores** o **Configuración → Trabajadores.**

Tipo:

- Fijo: salario mensual y fecha desde la cual rige.
- Ocasional: se paga por horas en la planilla.

El tipo antiguo «recolector» puede verse en registros viejos, pero uno nuevo solo puede ser fijo u ocasional.

Cree al menos:

- ANA JIMENEZ, puesto Recepción de Fruta, ocasional.
- LUIS CASTRO, ocasional, para labores.

Un trabajador inactivo no sirve como responsable de recepción.

## 7. Recepción de fruta

Menú **Recepción de fruta.**

Antes: fruta activa, asociado activo, trabajador activo con puesto Recepción de Fruta, y calibres vigentes en la fecha.

Pulse la acción de recibir. Complete:

- Fruta.
- Asociado.
- Responsable.
- Fecha y hora. No puede ser futura.
- Número de cajas, de 1 a 10 000.
- Peso bruto, si el modo es por kilos.

El programa resta 1,50 kg por caja (peso de la caja) y 0,50 kg por caja (merma de recepción). Ese neto es el del pago al asociado. En inventario entra el peso sin esa merma, todavía sin clasificar.

Ejemplo: 20 cajas y 460,00 kg brutos.

- Peso de cajas: 20 × 1,50 = 30,00 kg.
- Merma de recepción, solo para el pago: 20 × 0,50 = 10,00 kg.
- Neto del pago: 460,00 − 30,00 − 10,00 = **420,00 kg**.
- Inventario: 460,00 − 30,00 = **430,00 kg**.

La devolución al asociado, si la anota, queda en el recibo. No entra al inventario y no cambia el bruto ni el neto. Si hay devolución, el motivo es Exceso u Otro. Otro pide un texto de hasta 200 caracteres.

Al guardar debe verse el lote en la lista y, en Inventario, 430,00 kg sin clasificar. El pago sigue en 420,00 kg. No debe aparecer todavía por calibre en el alistado.

No se puede editar la recepción si el lote ya está en selección o en un alistado. Primero se anula esa etapa. Una recepción anulada no se vuelve a anular.

## 8. Selección de fruta

Menú **Selección de fruta.** Abra el lote recibido.

Mientras solo guarde el avance, el inventario sigue mostrando todo el lote como sin clasificar. Lo ya anotado en el avance no aparece como clasificado. En inventario el lote dice «En selección» y no deja clasificar, desclasificar, eliminar ni cambiar kilos o fecha.

Al emitir el recibo, los kilos pasan a los calibres. Cada calibre que después se quiera alistar necesita al menos una caja en la línea del recibo. Una línea con cero cajas no se ofrece en el alistado.

Ejemplo sobre los 420,00 kg:

- Supremo: 250,00 kg y 16 cajas.
- Extra: 170,00 kg y 4 cajas.
- Suma: 420,00 kg.

Compruebe el recibo en Selección: Supremo 250,00 y Extra 170,00, que suman el pago de 420,00 kg. En inventario queda el peso sin cajas de cada calibre y el lote suma 430,00 kg entre sus lugares. El sin clasificar de ese lote debe quedar en cero.

El recibo se puede editar mientras las reglas del lote lo permitan. Si ya hay alistado que tomó esa fruta, el programa debe impedirlo: anote el mensaje.

Si al pesar todas las cajas el peso sin cajas es menor que el de la recepción, y la diferencia no pasa de la merma ya informada, el recibo del asociado sigue en el neto de la recepción. El inventario guarda el peso pesado. La diferencia queda como merma real en Estadísticas. Si la baja es mayor que esa merma, el programa no deja emitir el recibo.

Ejemplo: la recepción física fue de 430,00 kg y la merma informada de 10,00 kg. Si la selección pesa 425,00 kg, el pago sigue en 420,00 kg, el inventario queda en 425,00 kg y la merma real de la selección es 5,00 kg.

## 9. Inventario

Menú **Inventario.**

Muestra la fruta por calibre y lugar: cajas fuera de cámara, cámaras, y el sin clasificar. Lo entregado y la merma no se ofrecen para alistar.

Acciones del lote, cuando no hay avance de selección ni inventario físico abierto:

- Ver distribución.
- Mover entre cámara y cajas.
- Clasificar o devolver a sin clasificar, solo si todavía no hay recibo de selección.
- Corregir registro.
- Eliminar lote, solo si no está usado.

**Recalificación de inventario.** Pasa kilos de un calibre a otro en el mismo lote, del lote más antiguo primero. No cambia el total del lote ni reescribe el recibo ya pagado. Ejemplo: de 250,00 kg de Supremo, pasar 20,00 kg a Primera. Deben quedar Supremo 230,00 y Primera 20,00. Primera solo se puede alistar si el lote ya tiene recibo de selección.

**Hacer inventario.** Solo administrador. Una toma abierta por fruta. Se cuenta por calibre y lugar, y el sin clasificar por lote. Vacío significa «no contado». Cero significa «no había nada».

Si hay menos, la causa es Merma u Otra. Otra pide un detalle de al menos 3 caracteres. La merma se reparte entre los lotes de ese calibre en ese lugar, según los kilos de cada uno, sin tocar los kilos ya reservados por un avance. Si en un lugar falta y en otro sobra la misma cantidad, el programa lo trata como un traslado.

Mientras el inventario físico está abierto no se puede mover, recalificar, clasificar, cerrar un alistado ni emitir un recibo de selección.

No existe el botón Registrar lote. Los lotes entran por Recepción.

## 10. Alistado de fruta

Menú **Alistado de fruta → Nuevo alistado.**

1. Busque el cliente.
2. Si tiene cajas de 10 kg, el texto debe decir que cada caja se llena con 11,50 kg.
3. En la salida indique el calibre que se entrega, el neto solicitado, las cajas y el peso bruto.
4. En la tabla de inventario elija el calibre, la cantidad a alistar, o marque **Hay menos** si en cámara hay menos de lo registrado.

Reglas:

- El peso neto de la salida es el bruto menos 1,50 kg por caja. No hay merma del cliente.
- Los kilos a alistar, sin contar la merma de «Hay menos», tienen que ser iguales a ese neto. Si no, **Finalizar alistado** permanece bloqueado. **Guardar avance** sí se puede.
- La fruta sale del lote más antiguo. Si marca Hay menos, esa diferencia se reparte entre todos los lotes de ese calibre según sus kilos, y al finalizar deja de estar disponible.
- Un avance no baja la pantalla de Inventario, pero otro alistado ya no ofrece esos kilos.
- Al finalizar, el neto pasa a entregado y la merma de Hay menos a merma. Se imprime la etiqueta general. Guardar avance no imprime.
- Un alistado listo se puede **Editar** o **Anular** solo si no está facturado. Editar devuelve los kilos a cajas fuera de cámara. Si ya está facturado, esos botones no aparecen y el estado dice «Listo · Facturado».

Ejemplo de una salida correcta, cliente de cajas de 10 kg, Supremo:

- Neto solicitado: 100,00 kg.
- Cajas: 10.
- Peso bruto: 115,00 kg.
- Peso de las cajas: 15,00 kg.
- Peso neto: 100,00 kg.
- Contra el pedido: Alcanza.
- A alistar: 100,00 kg de Supremo.

Después de finalizar, Inventario debe mostrar Supremo con 150,00 kg menos que antes de esta salida (250,00 − 100,00), si no hubo Hay menos ni recalificación.

Prueba aparte de Hay menos: con 150,00 kg registrados, indicar que hay 147,00. La merma es 3,00 kg. Si todo está en un solo lote, los 3,00 kg quedan en ese lote. Luego se alistan 100,00 kg de los 147,00. Al finalizar quedan disponibles 47,00 kg y 3,00 kg de merma que no se vuelven a alistar.

## 11. Ventas

Menú **Ventas → Nuevo tiquete.**

Solo lista alistados en estado listo y sin tiquete. Elija el alistado, el precio por kilo y la forma de cobro. El tiquete interno calcula IVA del 1 %.

Con 100,00 kg a 1 500 colones:

- Venta: 150 000,00.
- IVA 1 %: 1 500,00.
- Total: 151 500,00.

Emitir marca el alistado como facturado. Imprimir saca el tiquete interno. Anular el tiquete deja el alistado libre para venderlo otra vez. No devuelve la fruta al inventario. Si el tiquete ya tiene una devolución, no se puede anular. Si Hacienda ya aceptó un comprobante, anular el tiquete no envía la nota de crédito.

En el tiquete emitido, **Devolución total** anula la venta y devuelve toda la fruta al inventario, fuera de cámara. El alistado no queda libre para venderlo otra vez: esa salida ya se cerró. La fruta se puede alistar de nuevo.

La devolución parcial sigue en el mismo tiquete. En cada línea anote los kilos que regresan y, si hace falta, una nota de hasta 200 caracteres. Pulse **Registrar devolución**. El tiquete sigue emitido, el monto se recalcula con los kilos que quedan y el IVA del 1 % sobre ese nuevo subtotal. Si la venta estaba pagada, el cobro vuelve a pendiente.

En el mismo tiquete está el panel de Hacienda:

- Tipo **Factura** (01), ya seleccionado. Exige identificación, correo y dirección del cliente. Si falta algo, el botón de emitir queda bloqueado.
- **Tiquete electrónico (cuando el cliente no requiere factura)** (04). No exige esos datos del cliente.
- Condición de venta, plazo si es crédito, y medio de pago.

Emitir en STAG envía el XML. Un recibido no es lo mismo que aceptado. Use **Consultar** hasta ver Aceptado o Rechazado. XML y PDF se descargan del comprobante. Si hay error de comunicación, **Reintentar**. El reintento automático corre cada dos minutos.

El IVA de Hacienda sale del CABYS del producto, no del 1 % del tiquete interno. Pueden coincidir o no.

### Nota de crédito y devolución al inventario

Sobre un comprobante 01 o 04 aceptado, pulse **Nota**.

- Nota de crédito 03 o nota de débito 02.
- Código de referencia. El 06 es «Devolución de mercancía». El 16 no se ofrece aquí.
- Razón, de 3 a 180 caracteres.
- Casilla **La fruta vuelve al inventario**, solo en la nota de crédito.

Si marca la casilla, los kilos de la nota salen de lo entregado y vuelven como cajas fuera de cámara. Se pueden alistar de nuevo. La merma de Hay menos no vuelve. El alistado y el tiquete siguen facturados. La pantalla del comprobante debe decir «La fruta volvió al inventario».

La nota de la pantalla cubre el comprobante completo. Una segunda nota no puede devolver los mismos kilos.

Si no marca la casilla, solo se corrige la factura.

## 12. Compras

Menú **Compras.** Solo administrador.

**Factura de compra.** Dos orígenes:

- Manual: se escribe el emisor y las líneas.
- Desde selección: elige un recibo de selección ya emitido. Carga al asociado, los calibres, los kilos y el precio. Hay que completar barrio (5 a 50 caracteres), actividad económica del asociado (6 caracteres, por ejemplo 0122.9) y el código comercial de cada línea. Si el asociado no tiene correo, se usa el de la asociación.

**Mensaje receptor.** Cuando el asociado ya emitió su factura. Se carga el archivo XML desde la máquina, no se pega el texto. Luego se responde aceptar, aceptar parcial o rechazar.

## 13. Transporte

Menú **Unidades de transporte.**

Pestaña **Unidades de transporte → Nueva unidad**: placa y alias. Se puede inactivar.

Pestaña **Guías de transporte → Nueva guía**: elige la unidad y las líneas. Se puede editar, anular e imprimir. La impresión deja espacio para anotar a mano la fecha, el nombre, la firma y la devolución. Anular una guía no devuelve fruta al inventario.

## 14. Labores, planilla, gastos y activos

### Registro de labores

**Nueva labor.** Trabajador, fecha, tipo de labor y horas o jornal según pida la pantalla. Guardar. La labor inactiva deja de contarse. Estas horas alimentan la planilla del ocasional.

### Planilla

Tres pestañas: **Cálculo de planilla**, **Aguinaldos** y **Detalles de pagos de nómina**.

En el cálculo se elige el periodo, se revisan los fijos por su salario y los ocasionales por las horas, y se pulsa **Calcular planilla**. Las deducciones salen de las reglas guardadas en el sistema. Este manual no copia los porcentajes de la CCSS: compárelos con lo que muestre la pantalla y con la regla vigente. Una planilla calculada queda en **Planillas registradas**, donde se puede ver el detalle y el pago.

Aguinaldos usa el historial de salarios del periodo que pida la pantalla. No lo calcule de memoria si no tiene todas las planillas del año de prueba.

### Gastos

Menú **Gastos**. Abre el historial de gastos de la asociación. **Registrar gasto** pide categoría, fecha, monto y detalle. Se puede editar. Desactivar hace que deje de sumar en el mes; activar lo vuelve a sumar.

El menú solo registra gastos de la asociación. No hay gastos por lote ni gastos generales.

### Activos

Menú **Activos**. Lista, alta, ficha, edición y depreciación. Exige categoría. El cálculo de depreciación es el que muestra la pantalla del activo; confronte la cuota con el costo, la vida útil y el método que haya guardado en la ficha.

## 15. Estimación de cosecha

Menú **Estimación de cosecha → + Nuevo período.**

Indique el periodo, la estimación general y, si quiere, la de cada asociado o finca. **Calcular** reparte o totaliza según los datos cargados. Puede editar o eliminar el periodo si el programa lo permite. Estadísticas, pestaña Aguacate, compara estimado contra recibido cuando hay ambos datos.

## 16. Estadísticas

Menú **Estadísticas**. Solo administrador. Es una sola pantalla con pestañas. Filtre por periodo y, donde exista, por fruta.

| Pestaña | Qué muestra | Qué tiene que existir |
| --- | --- | --- |
| Tablero | Kilos recibidos y vendidos del periodo | Recepciones y ventas |
| Fruta | Existencia por calibre | Inventario |
| Merma | Merma esperada de la recepción y merma real (selección, alistado Hay menos e inventario físico con causa merma) | Lotes recibidos en el periodo |
| Asociados | Recibido, liquidado, por pagar y retención | Recibos de selección |
| Ventas | Kilos y precios por calibre y por cliente | Tiquetes no anulados |
| Dinero | Tiquete, venta, liquidación, diferencia y cobro | Ventas y liquidaciones |
| Aguacate | Estimado contra recibido | Estimación y recepciones |

En el ejemplo de este manual, con el lote de 420,00 kg netos y 10,00 kg de merma de recepción:

- Merma esperada del periodo, si ese es el único lote: 10,00 kg.
- Si en la selección el peso sin cajas bajó 5,00 kg dentro de esa merma, y no hubo alistado ni inventario físico: merma real 5,00 kg. El pago sigue en 420,00 kg. Esperada menos real: 5,00 kg.
- Si además se finalizó Hay menos de 3,00 kg y no hubo inventario físico, sin merma en la selección: merma real 3,00 kg.
- Esperada menos real, en ese caso: 7,00 kg.

No hay columna de merma del cliente.

Los textos quedan a la izquierda y los números a la derecha.

## 17. Inicio

Menú **Inicio**. Resume la operación reciente. Sirve para ver que, después del recorrido, aparecen la recepción, el alistado o los avisos que el tablero consulta. No sustituye a cada módulo.

## 18. Plataforma

Solo superadministrador, en las direcciones de clientes, planes y puestos de trabajo de la plataforma. Elegir una organización permite operarla. **Cambiar organización** vuelve a la lista. No use esta zona para las pruebas diarias de fruta.

## 19. Qué comprobar al cerrar el recorrido

- El lote suma siempre lo recibido: clasificado, sin clasificar, entregado y merma.
- Un alistado facturado no se edita ni se anula.
- La nota de crédito con la casilla marcada aumenta las cajas fuera de cámara y no duplica la devolución.
- La nota sin la casilla no mueve el inventario.
- Un avance de selección no clasifica.
- Un avance de alistado reserva kilos para otro alistado, pero Inventario no baja hasta finalizar.
- Hacienda en pruebas no es una factura de producción.
