# 0025 · Material concreto, no genérico

Referencias aprobadas como base el 23 de diciembre de 2026: [mockups/0025](mockups/0025). Falta la opinión de una docente de 1.º y 3.º.

## Qué hace concreto a un material

1. **PDA oficiales.** Contenido y PDA salen literales del catálogo; el modelo los elige de la lista cerrada de su grado y nunca los redacta.
2. **Un problema del grupo.** Parte de una situación con cantidades, no de «la importancia de…».
3. **Instrucciones que se pueden seguir.** Qué dice la docente, qué hace el alumnado y con qué material. En matemáticas, las cuentas vienen resueltas para ella.
4. **Qué observar.** Cada sesión deja una evidencia y dice una conducta visible.
5. **Anexos que se resuelven.** El dibujo da información necesaria. En 1.º: poco texto, letra grande y renglones. Se imprimen en blanco y negro.
6. **Rúbricas del proyecto.** Cada nivel describe algo de ese trabajo; no «excelente, bueno, regular».

7. **La metodología del campo.** Cada proyecto sigue la que la SEP sugiere para su campo principal y rotula las sesiones con sus momentos (tabla de abajo). También dice su escenario.

El texto de los PDA y su tabla los pone el código, igual que el formato y los dibujos. Los datos de identificación los escribe el modelo con lo que sabe del grupo; docente y fechas quedan en blanco si no se dijeron.

## Metodología por campo

Pedido de una docente, 23 de diciembre de 2026. Es una guía: ella puede cambiarla o combinarla.

| Campo principal | Metodología | Estructura | Termina en |
|---|---|---|---|
| Lenguajes | Proyectos Comunitarios | 3 fases, 11 momentos | Obra, texto o expresión artística |
| Saberes y Pensamiento Científico | Indagación con enfoque STEAM | 5 fases | Solución o prototipo |
| Ética, Naturaleza y Sociedades | Aprendizaje Basado en Problemas | 6 momentos | Solución justificada |
| De lo Humano y lo Comunitario | Aprendizaje Servicio | 5 etapas | Acción o servicio directo |

Escenarios: de aula, escolar y comunitario. Los nombres de los momentos viven en `NEM_METODOLOGIAS` (`curriculum.py`).

## Elementos mínimos de una planeación

La SEP no obliga a un formato único; estos apartados son los que Luna entrega siempre (`planning_rules.py`), también en una sola clase:

1. Identificación: escuela, docente, fase, grado y grupo, fechas, sesiones, escenario y metodología.
2. Situación problema: lo que detona el trabajo.
3. Propósito.
4. Contenidos y PDA.
5. Ejes articuladores y cómo se notan.
6. Producto.
7. Secuencia: sesiones con momento, organización, inicio, desarrollo, cierre, recursos y evidencia.
8. Recursos y Libros de Texto Gratuitos, sin inventar páginas.
9. Ajustes razonables.
10. Evaluación formativa: criterios, momentos, instrumentos, auto, co y heteroevaluación, y qué hacer si no se logra.

Sólo las órdenes de planear reciben estas reglas y el catálogo de su grado (unos 11,000 tokens). El modelo devuelve las claves en un campo aparte (`pda`, como mucho ocho, sólo valores del grado) y el código pone la tabla literal en el apartado «Contenidos y PDA» y quita los PDA que haya redactado el modelo: el texto que siga a ese título y las tablas de campo, contenido y PDA. Lo demás del documento no se toca, y nada si no eligió claves. Las sesiones citan «PDA 1», «PDA 2» por ese orden. El número de estudiantes sale de la lista del grupo; no viaja ningún nombre. Secundaria, preescolar y los grupos con varios grados aún no tienen catálogo, y el nivel se reconoce por el grado o por el nombre de la escuela («Secundaria Técnica 12»); una escuela cuyo nombre no lo dice se toma como primaria hasta que el grupo guarde su nivel. Sin catálogo, la tabla queda para llenar y Luna lo avisa.

## A prueba de formatos

Decisión de producto, 23 de diciembre de 2026: hoy se entrega con el formato de Acenta, porque la escuela de la docente que nos orienta no exige uno. Más adelante cada escuela podrá traer el suyo, así que nada debe atarnos a éste:

- **Contenido y formato van separados.** Lo que se planea son los diez elementos de arriba; el PDF es sólo una forma de presentarlos. `planning_rules.py` define el contenido y `pdf_markdown.py` lo dibuja.
- **Cada elemento se reconoce por su nombre,** no por su lugar en la hoja: así un formato puede reordenarlos, renombrarlos u omitirlos.
- **Cambiar de formato no gasta IA** ni cambia lo que la docente ya corrigió.
- **Luna configura el formato por chat.** «Pon la evaluación antes de la secuencia», «llámale intención didáctica al propósito», «usa este formato» con un archivo. Luna propone el cambio, muestra cómo queda, y se guarda sólo cuando la docente lo confirma; se puede deshacer. No hay pantalla de configuración aparte.
- **Un formato que no se entiende no se adivina:** se muestra qué campo quedó sin correspondencia y se conserva el PDF de Acenta.

Antes de guardar proyectos en su propia tabla (#231) hay que guardar estos elementos por separado, no sólo el Markdown. El trabajo está en [#234](https://github.com/eliancanul/AulaLista-SaaS/issues/234).

## Catálogo (primer corte)

`src/aulalista_api/data/pda_primaria.json`: 247 contenidos y 1,327 PDA de los Programas Sintéticos de las fases 3, 4 y 5 (SEP, 2025), extraídos por celda de sus tablas, con número y página de origen. Los PDF no se guardan en el repositorio. Donde el panorama y las tablas del programa no coinciden, manda la tabla. Un contenido puede existir en un solo grado de su fase.

El `id` es `f<fase>-<campo>-<contenido>-<grado>-<n>`; cambiar el orden del archivo cambia los `id`, así que una edición nueva de los programas necesita otro prefijo.

## Después

Planeación con este formato, anexos con dibujos, instrumentos por proyecto y herramientas didácticas. Cada corte se mide con temas de 1.º y 3.º.
