# 0027 · Rúbricas y listas de cotejo con la lista del grupo

Diseño aprobado como base: [5-rubrica.png](mockups/0025/5-rubrica.png). Continúa [0025](0025-material-concreto.md) y repite el modo de trabajo de [0026](0026-hojas-con-dibujos.md): la IA da datos, el código valida y dibuja.

## Qué recibe la docente

Un PDF listo para imprimir con los criterios de ese trabajo y una fila por cada estudiante de su lista. No hay que copiar nombres.

- **Rúbrica:** tabla de 3 a 5 criterios por 4 niveles («Lo logra solo · 4», «Lo logra · 3», «En camino · 2», «Necesita apoyo · 1»); después el registro del grupo (número, nombre, una columna por criterio, total y siguiente paso) y dos recuadros: qué hacer si varios quedaron en camino y un reto para quien ya lo logra.
- **Lista de cotejo:** de 4 a 8 indicadores que se responden con sí o no, y el registro del grupo con una columna por indicador. La clave impresa es «✓ sí · • en proceso · – todavía no».

## Reglas

1. **Los nombres nunca van a la IA.** El código los toma de la lista activa del grupo al terminar la respuesta y sólo los pone en el PDF. El texto de origen que se guarda y vuelve a la IA para corregir lleva los criterios, no los nombres.
2. **Cada nivel describe algo de ese trabajo.** Se rechazan los niveles repetidos entre sí o hechos sólo de una palabra de calificación («excelente», «bueno», «regular», «suficiente»…).
3. **Los niveles 3 y 4 no son el mismo con «muy».** El prompt pide que cada paso cambie lo que se ve: cantidad, apoyo o explicación.
4. **Cuándo aparece.** Si la docente pide una rúbrica, lista de cotejo o instrumento, y siempre que se planea en primaria: una planeación trae uno, el que convenga a su producto. En 1.º y 2.º se prefiere la lista de cotejo. La planeación lo cita por su título.
5. **Sin lista de alumnos** salen 25 renglones numerados en blanco. Con lista, los que haya, en orden de número; la tabla sigue en otra página con su encabezado repetido.
6. **Los límites de la hoja mandan.** Tamaño carta, blanco y negro legible, márgenes de los otros PDF. La rúbrica cabe en la primera página junto con el inicio del registro; una fila nunca se parte.
7. **Si no sale, se dice** y se entrega lo demás. El instrumento comparte el único reintento de las hojas, con su mismo tope de tiempo y presupuesto; el reintento nunca borra lo que ya salió.
8. **Fuera de primaria** también se puede: no depende del catálogo de PDA. Al planear sólo es automático donde hay reglas de planeación.

## Datos

`documento.instrumento` (o `null`), unión cerrada por `tipo`:

- `rubrica`: `titulo` (≤ 80), `criterios` [3–5]: `corto` (una palabra ≤ 16, encabezado del registro, distinta de las otras), `criterio` (≤ 80), `niveles` {`nivel_4` (lo logra sin ayuda), `nivel_3`, `nivel_2`, `nivel_1` (necesita apoyo)} (≤ 130 cada uno); `si_en_camino` (≤ 220) y `reto` (≤ 220).
- `cotejo`: `titulo`, `indicadores` [4–8]: `corto` (≤ 16), `indicador` (≤ 120, empieza con verbo en presente); `si_en_camino` (≤ 220).
- Los largos se piden en las instrucciones y los comprueba la validación; no viajan en el esquema, porque ahí la API corta el texto a media frase.
- Si apretando los renglones todo cabe en una hoja, se aprieta (28 alumnos con un instrumento corto).

En el esquema el campo va después de `hojas` y antes de `contenido`, para que la planeación cite un instrumento que ya existe.

## Entrega

Se guarda como otro PDF del turno, «Rúbrica - …» o «Lista de cotejo - …», después del material y antes de las hojas; un turno puede dejar hasta cuatro. No cuenta para el límite de documentos. Repetir la misma operación no lo duplica. En Documentos se lee un resumen de los criterios, sin datos internos ni nombres.

## No incluye

Capturar calificaciones: la pestaña «Evaluar» sigue igual y no se conecta en este corte. Tampoco cambia las herramientas didácticas.

## Precisiones de la implementación

- «Al planear» es automático sólo con grado de primaria reconocido. A petición funciona en cualquier grado.
- Preguntar por una rúbrica («¿qué es…?», «¿cómo hago…?»), calificar con ella o «todo en sí» no la ofrece.
- Dos niveles que sólo se distinguen por «muy» cuentan como repetidos. Que un indicador empiece con verbo en presente se pide a la IA, no se valida.
- La letra de los criterios baja de 9.5 a 8 pt para que la primera página incluya el inicio del registro; si ni así cabe, se rechaza. Con muchas columnas sus encabezados van girados.
- Si sólo falló el instrumento, del reintento se toma nada más el instrumento.
- El PDF lleva nombres: vive en Documentos como cualquier otro y se borra desde ahí. Borrar a un estudiante no reescribe los PDF ya entregados.
