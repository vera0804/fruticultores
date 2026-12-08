# Datos de prueba

Escenario único. Todos los nombres llevan **PRUEBA** para distinguirlos de la operación real. No reemplace datos de asociados o clientes que ya vendan.

La fecha de trabajo es el día en que ejecute las pruebas. Tiene que caer dentro del periodo de calibres vigente.

## Organización

Use la asociación en la que ya entra el administrador. No cree otra organización para este recorrido, salvo que el superadministrador le indique un cliente de práctica.

## Personas

| Papel | Nombre que se escribe | Identificación | Notas |
| --- | --- | --- | --- |
| Responsable de recepción | ANA JIMENEZ PRUEBA | 1-0901-0001 | Ocasional. Puesto exacto: Recepción de Fruta |
| Labor ocasional | LUIS CASTRO PRUEBA | 1-0901-0003 | Ocasional. No sirve para recibir fruta |
| Asociado | CARLOS MENDEZ SOLANO PRUEBA | 1-0901-0002 | El sistema lo guardará en mayúsculas |
| Finca del asociado | Finca El Roble PRUEBA | — | En la ficha del asociado |
| Cliente con factura | COMERCIAL DEL VALLE PRUEBA | 3-002-999001 | Jurídica. Cajas de 10 kg |
| Cliente incompleto | CLIENTE SIN CORREO PRUEBA | — | Sin correo ni dirección. Solo para PR-026 |

Correo del cliente con factura: `prueba.comercial.valle@example.com`  
Teléfono: `88880002`  
Dirección de prueba: provincia, cantón y distrito reales de León Cortés que ofrezca el catálogo, señas `Frente al parque, local PRUEBA`.

Si el correo de ejemplo rebota en Hacienda, use un correo que sí reciba, y anótelo en el plan. El programa sí exige que el campo tenga forma de correo.

## Catálogos que deben existir

| Catálogo | Valor |
| --- | --- |
| Fruta | Aguacate, activa |
| Calibres del periodo | Supremo, Extra, Primera |
| Precio de liquidación de ejemplo | Supremo 1 000; Extra 900; Primera 700 colones por kilo |
| Cámara | Cámara 1 |
| Puesto | Recepción de Fruta |
| Afiliación | 5 000 colones, inicio el día 1 del mes de la prueba, sin fecha de cierre |
| Categoría de gasto | Prueba operativa |
| Categoría de activo | Equipo de prueba |
| Unidad de transporte | Placa PRB001, alias Camion prueba |

El precio de liquidación es el del calibre. El precio de venta del tiquete es independiente: 1 500 colones por kilo.

## Recepción del lote principal

| Dato | Valor |
| --- | --- |
| Cajas | 20 |
| Peso bruto | 460,00 kg |
| Peso de las cajas | 20 × 1,50 = 30,00 kg |
| Merma de recepción | 20 × 0,50 = 10,00 kg |
| Neto que entra | 460,00 − 30,00 − 10,00 = 420,00 kg |
| Devolución al asociado | Ninguna en este lote |

Ese neto entra sin clasificar. Todavía no se puede alistar.

## Selección

| Calibre | Kilos | Cajas en la línea |
| --- | --- | --- |
| Supremo | 250,00 | 16 |
| Extra | 170,00 | 4 |
| Suma | 420,00 | 20 |

La suma de kilos tiene que ser el neto recibido. Cada línea que se quiera alistar lleva al menos una caja. Mientras sea solo un avance, Inventario sigue en 420,00 kg sin clasificar.

## Recalificación opcional

Pasar 20,00 kg de Supremo a Primera:

- Supremo queda en 230,00 kg.
- Primera queda en 20,00 kg.
- El lote sigue en 420,00 kg.

Si se hace esta prueba, devuelva los 20,00 kg a Supremo antes del alistado, para que los números de abajo no cambien.

## Alistado que cuadra

Cliente de cajas de 10 kg.

| Dato | Cálculo |
| --- | --- |
| Neto solicitado | 100,00 kg |
| Cajas | 10 |
| Llenado sugerido | 11,50 × 10 = 115,00 kg brutos |
| Peso de las cajas | 10 × 1,50 = 15,00 kg |
| Peso neto | 115,00 − 15,00 = 100,00 kg |
| Kilos a alistar | 100,00 kg de Supremo |
| Contra el pedido | Alcanza, porque el neto es igual al solicitado |

Después de finalizar, sin Hay menos y sin recalificación:

- Supremo disponible: 250,00 − 100,00 = 150,00 kg.
- Extra disponible: 170,00 kg.
- Entregado de Supremo: 100,00 kg.
- Suma del lote: 150,00 + 170,00 + 100,00 entregados = 420,00 kg.

## Hay menos, en una prueba aparte

Use un saldo conocido de un solo lote. Ejemplo con 150,00 kg registrados:

| Dato | Cálculo |
| --- | --- |
| Encontrado | 147,00 kg |
| Merma | 150,00 − 147,00 = 3,00 kg |
| A alistar | 100,00 kg |
| Queda disponible | 47,00 kg |

Si hubiera dos lotes, por ejemplo 20,00 y 18,00 kg, y la merma fuera 3,00 kg, el reparto por kilos sería 1,58 kg y 1,42 kg. No cargue los 3,00 kg solo al lote más viejo.

## Tiquete interno

| Dato | Cálculo |
| --- | --- |
| Kilos | 100,00 |
| Precio | 1 500 colones |
| Venta | 150 000,00 |
| IVA del tiquete | 1 % = 1 500,00 |
| Total | 151 500,00 |

El IVA de la factura de Hacienda no usa este 1 % por fuerza. Usa la tarifa del CABYS del producto. Anote esa tarifa al probar y calcule el impuesto del XML con ella.

## Nota de crédito con devolución

Sobre los 100,00 kg netos entregados:

- Con la casilla marcada, vuelven 100,00 kg a cajas fuera de cámara.
- Supremo disponible pasa de 150,00 a 250,00 kg, si no hubo Hay menos.
- Los 420,00 kg del lote se mantienen: lo entregado baja 100,00 y las cajas suben 100,00.
- Una segunda nota con la casilla no suma otros 100,00 kg.

## Afiliación, gasto, activo y estimación

| Dato | Valor |
| --- | --- |
| Afiliación del mes | 5 000,00 |
| Gasto de prueba | 2 500,00, detalle Gasto PRUEBA |
| Activo | Balanza PRUEBA, costo 120 000,00 |
| Estimación del asociado | 1 000,00 kg |
| Labor | 8 horas de LUIS CASTRO PRUEBA |

La cuota de depreciación y el monto de la planilla se leen en pantalla. Dependen del método del activo y de la tarifa del trabajador, que este escenario no fija para no contradecir una regla ya guardada.

## Lo que no debe mezclarse

- La merma de recepción (10,00 kg) no es la merma de Hay menos ni la del inventario físico.
- La devolución anotada en la recepción no entra al inventario.
- La devolución del cliente solo mueve inventario si la nota de crédito lleva la casilla.
- Anular el tiquete no devuelve fruta.
- Anular un alistado no facturado sí devuelve la fruta a cajas fuera de cámara.
