# 0018 · Persistencia de «Mi grupo»

Estado: propuesta de contrato, 2026-12-06. Falta revisión del propietario y no hay código.
El propietario pidió esta spec y autorizó refactorizar la base de datos si hace falta.
Sustituye el almacén en memoria de [0016](0016-mi-grupo-chat-luna.md) y [0017](0017-rediseno-barro.md); conserva sus contratos de producto y UX.
Sigue los patrones de [0001](0001-fundacion.md) (ámbito, versiones, reintentos), [0005](0005-autenticacion-local.md) (sesión) y [0014](0014-private-chat.md) (recibos acotados).

## Problema

Hoy todo lo de «Mi grupo» vive en `MemoryGroupRepository` (`web/src/acenta/grupo/store.ts`), sembrado con `fixtures.ts`. Eso incluye alumnos, asistencia, anexos, instrumentos, ciclo escolar, ficha e informe.
Al recargar se pierde todo, y además cualquier cuenta autenticada ve el mismo grupo ficticio.
Por eso ninguna docente puede usarlo con su grupo real.
El cambio de `attendanceTaken` y las filas `present` explícitas de la rama `feat/barro-pantalla-bitacora` ([PR #172](https://github.com/eliancanul/AulaLista-SaaS/pull/172)) forma parte del contrato que se persiste.

## Resultado

Una docente con sesión crea su grupo, configura el ciclo, da de alta a sus alumnos y pasa lista. Recarga, cierra sesión o entra desde otro dispositivo y encuentra exactamente lo mismo.
Otra cuenta no puede ver ni modificar nada de ese grupo.
Una marca que no llegó al servidor sigue visible y se puede reintentar; nunca se pierde en silencio.

## Decisiones

### Alcance

1. **Se persiste lo que captura la docente.** Son los datos de `GroupData` más `attendanceTaken`:
   - grupo y ciclo escolar con sus trimestres y días sin clase;
   - alumnos con su perfil, alta y baja;
   - asistencia por alumno y día, y los días con lista cerrada;
   - participación, notas de conducta, anexos del cronograma y sus marcas;
   - contenidos propios, instrumentos, sus contenidos y calificaciones;
   - adjuntos de planeación por mes y comentarios por alumno y trimestre (`savedComments`);
   - las partes manuales de la ficha de grupo por momento y del informe de rezago por periodo.
2. **Lo derivado se calcula al leer y nunca se guarda.** Esto incluye totales, porcentajes, conteos, trimestre o mes de un registro, cumplimiento de anexos, promedios de nivel, estado de la Entrega del mes y registros en días sin clase (`recordsOnNonClassDays`). Las funciones puras de `model.ts` siguen siendo la única implementación de esas reglas.
3. **El catálogo base de contenidos es código versionado, no datos de la docente.** Vive en el backend como lista estática con claves estables (`c-plantas`…). La docente sólo agrega contenidos propios.
4. **Fuera de alcance:**
   - IA y Luna real;
   - lectura real de planeaciones: la tarjeta de importar sigue siendo la simulación de 0016 y no escribe nada;
   - documentos reales y su almacenamiento;
   - cobro;
   - migrar datos del repositorio anterior o de `teacher_school_spaces`;
   - sincronización en vivo entre pestañas: otra pestaña ve los cambios al recargar o al volver a enfocarse;
   - los textos sugeridos `drafts` de los fixtures: en modo real no hay sugerencia hasta que exista IA.

### Propiedad y autorización

5. **Cada grupo pertenece a un ámbito personal con propietario explícito.** `class_group.scope_id` es obligatorio y todas las tablas hijas repiten `scope_id` con claves foráneas compuestas `(…_id, scope_id)`, como `source_version` en 0001. Así PostgreSQL rechaza referencias cruzadas entre ámbitos y entre grupos: un alumno de otro grupo no puede recibir una marca de este.
6. **Una sola autoridad: sesión → actor → ámbito propio.** Cada operación llama a `authorize(session, actor, scope)` dentro de su transacción, después de leer el cuerpo (0005). No hay fixtures, actores de prueba ni grupo por defecto en runtime.
   - Sin configuración auth, las rutas privadas responden 401: el servidor falla cerrado.
   - Grupo ajeno o inexistente responde el mismo 404.
   - Las escrituras exigen Origin exacto y CSRF de sesión.
   - Las respuestas llevan `Cache-Control: no-store`.
7. **Actor, propietario y pagador siguen separados.** El historial registra `actor_id`, la propiedad es del ámbito y el plan no se consulta para leer ni para escribir. Un impago no oculta ni borra datos; los derechos ante impago siguen en su puerta de cobro.
8. **Nada privado sale del servidor fuera del cuerpo de la respuesta** (0015 y 0017):
   - La URL del navegador, `history`, `localStorage`, `sessionStorage` e IndexedDB no llevan IDs de grupo o alumno, nombres ni marcas.
   - Las rutas de la API sí llevan IDs opacos, como las existentes.
   - Los logs no registran cuerpos, nombres ni USAER/BAP.

### Modelo de datos

9. **Tablas nuevas; ninguna existente se reutiliza ni se destruye.** La migración es `0020_mi_grupo`.
   - `teacher_school_spaces` es un JSONB por ámbito, sin revisión, que devuelve escuelas ficticias cuando está vacío. No sirve como dueño de alumnos y se deja intacto. Su relación con los grupos es pendiente P1.
   - `annex` (0013/0017) guarda documentos imprimibles generados, no la fecha del cronograma. `group_annex.printable_annex_id` puede apuntar a uno mediante `(annex.id, scope_id)`, ya único.
   - `teacher_print_settings` sigue siendo la fuente de los ajustes de impresora que cambia Luna.

   Por eso no hace falta una refactorización destructiva: la autorización se usa sólo si P1 decide unir escuelas y grupos.

| Tabla | Clave y restricciones que hace cumplir PostgreSQL |
|---|---|
| `class_group` | PK `id`; `uq(id, scope_id)`; `school`, `grade` y `name` de 1–120 caracteres sin NUL; `revision > 0` como contador de cambios del grupo. |
| `group_school_year` | PK `group_id`, 1:1 con el grupo; `start_on <= end_on` cuando ambos existen; `status IN ('active','archived')`. |
| `group_period` | PK `(group_id, n)`; `n BETWEEN 1 AND 3`; `start_on <= end_on`. La exclusión `EXCLUDE USING gist (group_id WITH =, daterange(start_on, end_on, '[]') WITH &&)` impide solapes y requiere `btree_gist`. |
| `group_non_class_day` | PK `(group_id, on_date)`; `reason IN ('cte','holiday','vacation')`; `label` de 0–80 caracteres. |
| `student` | PK `id`; `uq(group_id, list_number)`; `list_number > 0`; `left_on IS NULL OR left_on > joined_on`; checks de dominio para sexo, nombre propio, escritura (m1–m3), SISAT y libretas. |
| `student_sensitive` | PK `student_id`; `usaer_bap` de 1–500 caracteres; `expires_on` es obligatorio. Ver decisión 13. |
| `attendance_mark` | PK `(student_id, on_date)`; `status IN ('present','absent','late')`. Es la única fila por alumno y día. |
| `attendance_day_closed` | PK `(group_id, on_date)`. Es la lista cerrada del día. |
| `participation` | PK `(student_id, on_date)`; `count BETWEEN 0 AND 999`. |
| `behavior_note` | PK `id`; `note` de 1–1000 caracteres. |
| `group_annex` | PK `id`; `title` de 1–200 caracteres; `drive_url` nulo o `https://` de hasta 2048 caracteres; `project` y `subject` opcionales. |
| `annex_mark` | PK `(annex_id, student_id)`; `done boolean NOT NULL`; `note` de 0–500 caracteres. |
| `custom_content` | PK `id`; `field IN (4 campos)`; `title` de 1–200 caracteres. |
| `instrument` | PK `id`; `kind IN ('rubric','checklist','scale')`; `title` de 1–200 caracteres. |
| `instrument_item` | `(instrument_id, content_key)` único; `content_key` es una clave del catálogo o el UUID de un `custom_content` del mismo grupo; `field` se fija al insertar. |
| `grade` | PK `(instrument_id, student_id, content_key)`; `score BETWEEN 0 AND 4`; `on_date` obligatorio. Un trigger exige `score <= 1` en listas de cotejo. |
| `planning_attachment` | PK `id`; `month` con forma `YYYY-MM`; `url` `https://`. |
| `student_period_comment` | PK `(student_id, period_n)`; texto de 0–4000 caracteres. |
| `ficha_moment` | PK `(group_id, moment)`; `moment IN ('m1','m2','m3')`; `payload` JSONB de hasta 32 KiB. |
| `rezago_report` | PK `(group_id, period_key)`; `payload` JSONB de hasta 32 KiB. |
| `group_operation` | PK `id` (= `Idempotency-Key`); `uq(scope_id, id)`; `fingerprint` hex de 64; `actor_id`; `kind`; `group_revision`; `undoes` nulo; `created_at`. |
| `group_change` | PK `(operation_id, seq)`; `entity`, `key`, `before` y `after` en JSONB; nunca contiene USAER/BAP. |

10. **Cada fila mutable tiene `revision int > 0`**, que sube con cada cambio. Las fijas, como `attendance_day_closed`, no la necesitan.
11. **Lo que verifica la aplicación, dentro de la misma transacción y con el grupo bloqueado:**
    - el alumno está inscrito en la fecha (`enrolledOn`);
    - las escrituras nuevas caen en día de clase;
    - la fecha no pasa de mañana UTC;
    - el trimestre queda dentro del ciclo;
    - el tipo de instrumento sólo cambia sin calificaciones;
    - `content_key` existe en el catálogo base;
    - el esquema de los JSONB de ficha y rezago es válido;
    - los límites de cantidad: 20 grupos por ámbito, 60 alumnos por grupo, 100 pasos por operación.

    Las restricciones que dependen de otra tabla (trimestre dentro del ciclo, inscripción) también tienen un *constraint trigger* diferido. Así, una carrera entre dos conexiones no puede dejar datos inválidos.
12. **Mover fechas del ciclo nunca borra registros** (0016). Un registro que cae en un día sin clase o fuera del ciclo se conserva y se marca al leer.
    - Cambiar los límites del ciclo de forma que un trimestre quede fuera responde 422 `period_outside_year` y no recorta el trimestre.
    - Si se quita un contenido de un instrumento, sus calificaciones salen de la tabla viva, pero quedan en `group_change` y se recuperan con Deshacer.
13. **USAER/BAP vive aparte** (0016, decisión 8):
    - `student_sensitive.expires_on` es el día siguiente al fin del ciclo y un trigger lo recalcula al mover esa fecha.
    - Sin fecha de fin del ciclo, se rechaza con 422 `usaer_requires_end_date`.
    - Ninguna lectura devuelve una fila vencida. Cada transacción que toca el grupo borra primero sus filas vencidas.
    - Un comando de purga borra las de grupos que nadie abre (pendiente P3).
    - Archivar el ciclo borra USAER/BAP en la misma transacción.
    - El historial sólo registra «USAER/BAP cambió», nunca el texto. Así, al borrar la fila viva se borra también de las versiones anteriores.
14. **Historial sin borrado físico de lo capturado.** `group_operation` y `group_change` son de sólo inserción: un trigger rechaza UPDATE y DELETE, como en 0002/0012. Las tablas vivas admiten DELETE sólo cuando el contrato lo prevé:
    - quitar una marca de anexo, una calificación, un día sin clase, un contenido del instrumento o un adjunto;
    - el estado anterior queda siempre en `group_change`.

    No hay endpoints para borrar grupos ni alumnos: la baja es `left_on`. El rol runtime recibe sólo los GRANT de columnas necesarios, documentados en `docs/development.md`.

### Contrato HTTP

15. **Recursos.** Todas las rutas cuelgan de `/scopes/{scope}/groups`.
    - `GET /scopes/{scope}/groups`: resúmenes con `id`, `school`, `grade`, `name`, `school_year {start,end,status}` y `revision`. Lista vacía si no hay grupos; nunca devuelve uno de ejemplo.
    - `POST /scopes/{scope}/groups` con `Idempotency-Key`. El cuerpo es `{id, school, grade, name, school_year:{start,end}}` y crea grupo y ciclo. Los trimestres se configuran después.
    - `GET /scopes/{scope}/groups/{group}`: documento completo del ciclo con la forma de `GroupState` sin `today` ni `drafts`. Incluye `attendance_taken`, `revision` del grupo y `revision` por fila. Tiene un tope de 2 MiB; si se excede responde 413 `group_too_large` y queda abierto un incremento por rangos.
    - `POST /scopes/{scope}/groups/{group}/operations` con `Idempotency-Key` UUID: `{steps:[{type, …args, expected_revision?}]}`. Los pasos aplican todo o nada y forman una sola operación. Responde 201 con `{operation_id, group_revision, changes:[{entity,key,revision,value|null}]}`.
    - `GET /scopes/{scope}/groups/{group}/operations/{operation}`: el mismo recibo, para recuperar una respuesta perdida.
    - `POST /scopes/{scope}/groups/{group}/operations/{operation}/undo` con su propia `Idempotency-Key`: aplica el inverso registrado en `group_change`. Es una operación nueva con `undoes`.
16. **Los tipos de paso corresponden uno a uno con `GroupRepository`:**
    - `student.add`, `student.profile`, `student.withdraw`;
    - `attendance.set`, `attendance.close`;
    - `participation.bump` con delta ±1;
    - `behavior.add`;
    - `annex.add`, `annex.mark` (`done: null` borra), `annex.mark_all_done`;
    - `school_year.bounds`, `period.set`, `non_class_day.set` (`reason: null` borra), `school_year.archive`;
    - `instrument.create`, `instrument.update`, `instrument.toggle_content`, `content.add`, `grade.set` (`null` borra), `grade.fill_ungraded`;
    - `attachment.add`, `attachment.remove`, `comment.save`;
    - `ficha.set` y `rezago.set`, que cambian un campo por paso: `path` dentro del esquema más el valor.

    Las entidades nuevas llevan un UUID generado por el cliente. Así, `addStudent` y compañía pueden devolver su ID de forma síncrona. `list_number` lo asigna el servidor (máximo + 1 con el grupo bloqueado) y la respuesta lo corrige en el cliente.
17. **Granularidad: un control, una operación** ([ADR 0002](../adr/0002-ux-interpretacion-automatica.md), 0016 decisión 5).
    - No hay borradores ni botón «Guardar». `comment.save` y los textos de ficha y rezago se guardan al salir del campo o tras 800 ms sin escribir.
    - Una tarjeta de Luna que toca varias filas, como «faltaron Mateo y Ximena» o un anexo con excepciones, es **una** operación de varios pasos. Su «Deshacer» revierte exactamente esa operación.
    - `GroupRepository.restore(snapshot)` desaparece y lo sustituye `undo(operationId)`.
18. **Concurrencia por fila, no por grupo.**
    - Los pasos que sobrescriben un valor (`attendance.set`, `annex.mark`, `grade.set`, `student.profile`, `period.set`, `comment.save`, `ficha.set`/`rezago.set`, `instrument.update`) envían `expected_revision` de la fila; 0 significa que aún no existe. Una revisión obsoleta responde 409 `conflict` con el valor actual de esa fila y sin efectos.
    - Los conmutativos o de relleno no llevan CAS: `participation.bump`, `behavior.add`, `attendance.close`, `annex.mark_all_done`, `grade.fill_ungraded`, `student.add` y las altas. Por eso dos pestañas que suman participación no chocan.
    - Cada operación bloquea `class_group FOR UPDATE`, sube `revision` y escribe filas, operación y cambios en una sola transacción breve (ADR 0001, decisión 1).
    - Undo exige que cada fila afectada siga en la revisión que dejó la operación. Si no, responde 409 `undo_conflict` y no cambia nada.
19. **Reintentos idempotentes** (0001): la huella es el SHA-256 del JSON canónico de `{group, steps}`.
    - Misma clave y misma solicitud: el mismo recibo, aunque el grupo haya avanzado.
    - Misma clave con otra solicitud: 409 `conflict`.
    - Fallo antes del commit: ningún efecto parcial ni recibo.
20. **Errores.** Las respuestas devuelven `{detail}` con estos códigos:

    | Código HTTP | `detail` | Cuándo |
    |---|---|---|
    | 401 | `unauthorized` | Sin sesión válida |
    | 403 | `csrf_failed` | CSRF u Origin incorrecto |
    | 404 | `not_found` | Recurso ajeno o inexistente |
    | 409 | `conflict`, `undo_conflict` o `archived` | Revisión obsoleta, clave reutilizada, Deshacer imposible o ciclo de sólo lectura |
    | 413 | `too_large` | Cuerpo de más de 256 KiB |
    | 422 | `invalid_request`, `not_class_day`, `not_enrolled`, `period_outside_year`, `usaer_requires_end_date` o `kind_locked` | Validación de la decisión 11 |
    | 503 | `unavailable` | Servicio no disponible |

    Ningún error devuelve datos de otro ámbito.

### Frontend

21. **`HttpGroupRepository` implementa la misma interfaz** con tres cambios: `load()` asíncrono, `undo(operationId)` en lugar de `restore`, y `saveState()`, que devuelve `idle`, `saving`, `pending` u `error` por operación.
    - `snapshot()` sigue siendo síncrono sobre una copia local: cada método aplica el cambio de forma optimista, encola la operación y notifica.
    - Las vistas y `lunaEngine` no cambian su forma de leer.
    - `runLunaCommand` agrupa en una operación los pasos de una tarjeta, y `LunaTurn.undoSnapshot` pasa a ser `undoOperationId`.
22. **Cola de envío sólo en memoria** (0016, decisión 6). Cada operación genera su `Idempotency-Key` al encolarse y la conserva en todos sus reintentos. Las operaciones sobre la misma fila salen en orden y cada una usa la revisión que devolvió la anterior.

    | Respuesta | Qué hace la cola |
    |---|---|
    | Red caída o 5xx | Reintento con espera creciente; la tarjeta dice «Pendiente de enviar» y ofrece «Reintentar ahora». |
    | 401 | Pausa la cola y pide iniciar sesión otra vez. Tras reentrar con la misma cuenta reenvía las mismas claves. Con otra cuenta, el 404 deja las marcas como no guardadas y nunca las aplica a esa cuenta. |
    | 409 `conflict` | El control muestra el valor del servidor y, en ocre, el de la docente con «Usar el mío», que reenvía con la nueva revisión. |
    | 422 | El control conserva lo escrito con el error en texto. |

    Mientras la cola tenga operaciones sin confirmar, `beforeunload` avisa antes de cerrar la pestaña. Nada se escribe en el almacenamiento del navegador.
23. **Modo «Datos de ejemplo».** `MemoryGroupRepository` y `fixtures.ts` se quedan para pruebas y para este modo.
    - Se entra sólo con una acción explícita, «Explorar con datos de ejemplo», desde el estado vacío.
    - Requiere sesión, porque no es un acceso anónimo ni un actor de prueba: los fixtures contienen alumnos ficticios, no identidades.
    - Una franja fija dice «Datos de ejemplo · no se guardan».
    - Nunca llama a la API de grupos, y salir de él vuelve al grupo real.
    - Que el modo exista en producción es el pendiente P2. Si el propietario lo rechaza, se monta sólo en el build de pruebas.
24. **Estado vacío y alta de grupo con las pantallas existentes.** Sin grupos, Luna y las vistas de grupo muestran tres pasos:
    1. crear el grupo en la entrada **Escuelas y grupos** del menú de cuenta (0017, decisión 4): escuela, grado, grupo, inicio y fin del ciclo;
    2. configurar trimestres y días sin clase en **Ciclo escolar** (`SchoolYearView`, oscuro/17);
    3. dar de alta alumnos en **Alumnos** (`StudentsView`, oscuro/13).

    Luna responde con esos accesos en lugar de inventar datos. No se diseña una pantalla nueva; el formulario de alta dentro de Escuelas y grupos necesita su mockup en el issue 9.
25. **`today` es la fecha local del dispositivo**, no un valor del fixture. La cápsula de grupo de 0017 cambia el grupo activo y recarga su documento. Luna actúa sólo sobre el grupo activo, como en 0016.

## Verificación

- **PostgreSQL real**, con rol runtime y sin privilegios de dueño:
  - unicidad de asistencia por alumno y día, de lista cerrada por grupo y día, y de marca por alumno y anexo;
  - trimestres sin solape y dentro del ciclo;
  - claves compuestas que rechazan alumno o anexo de otro grupo o ámbito;
  - historial inmutable;
  - GRANT mínimos.
- **Carreras con dos conexiones:**
  - dos `attendance.set` con la misma revisión: una gana y la otra recibe 409;
  - dos `student.add` simultáneos: números de lista distintos;
  - dos `participation.bump`: suma 2;
  - misma clave en paralelo: un solo efecto;
  - Deshacer contra una corrección posterior: `undo_conflict`.
- **USAER/BAP:**
  - otra cuenta no lo lee;
  - sin fecha de fin del ciclo se rechaza;
  - el día siguiente al fin no aparece en ninguna lectura y queda purgado;
  - archivar lo borra;
  - `group_change` nunca contiene el texto.
- **API:**
  - aislamiento de A y B en cada ruta, con el mismo 404;
  - 401 sin sesión o sin configuración auth;
  - CSRF y Origin;
  - replay y reutilización de clave;
  - recibo recuperable;
  - lote atómico (un paso inválido no aplica nada);
  - límites de tamaño y cantidad;
  - escrituras en ciclo archivado.
- **Frontend:**
  - pruebas de contrato de `HttpGroupRepository` contra el mismo conjunto de casos que `MemoryGroupRepository`;
  - cola ante red caída, 401, 409 y 422;
  - ningún dato en URL, history ni almacenamiento.
- **Navegador (Chromium conectado a PostgreSQL desechable):**
  - crear grupo, configurar el ciclo, dar de alta alumnos, pasar lista por Luna y por Bitácora, recargar y ver lo mismo;
  - sin red, «Pendiente de enviar» y luego guardado al volver;
  - aviso al cerrar con la cola pendiente;
  - modo de ejemplo sin llamadas a `/groups`.
- **Comprobación humana:** el recorrido completo en escritorio y en un celular de 390 px con datos ficticios. Las pruebas sintéticas no acreditan uso real ni un piloto.

## Issues propuestos (un PR cada uno)

1. **Migración 0020: grupo, ciclo y alumnos.** Tablas `class_group`, `group_school_year`, `group_period`, `group_non_class_day`, `student`, `group_operation` y `group_change`, con restricciones, triggers y GRANT. Depende de: nada.
2. **API de grupos y operaciones base.** Listar, crear y leer el grupo; operaciones con idempotencia, recibo e historial para los pasos de alumnos y ciclo. Depende de 1.
3. **Bitácora persistente.** Tablas y pasos de asistencia, lista cerrada, participación, conducta, anexos y marcas. Depende de 2.
4. **Evaluar y Entrega persistentes.** Contenidos propios, instrumentos, calificaciones, comentarios y adjuntos. Depende de 2.
5. **Resguardo de USAER/BAP.** `student_sensitive`, vencimiento, purga en transacción y comando de purga; archivar borra. Depende de 2.
6. **Deshacer y lote atómico.** Ruta de undo, `undo_conflict` y pruebas de carreras. Depende de 3 y 4.
7. **Ficha e informe persistentes.** `ficha_moment`, `rezago_report` y los pasos `ficha.set` y `rezago.set` con esquema validado. Depende de 2.
8. **`HttpGroupRepository` y cola en memoria.** Interfaz con `load`, `undo` y `saveState`, estados de la tarjeta y aviso al cerrar; el repo en memoria queda en las pruebas. Depende de 2; usa 3–7 conforme existan.
9. **Estado vacío, alta de grupo y modo de ejemplo.** Accesos a Escuelas y grupos, Ciclo escolar y Alumnos, con su mockup; franja de «Datos de ejemplo». Depende de 8 y de P2.
10. **Luna sobre el repo HTTP.** `runLunaCommand` en operaciones de varios pasos y Deshacer por operación; la ficha y el informe guardan sus campos. Depende de 6, 7 y 8.
11. **Recorrido de recarga en navegador y documentación.** Prueba Chromium de punta a punta, GRANT en `docs/development.md` y límites en el README. Depende de 9 y 10.

## Pendientes del propietario

- **P1 · Escuelas y grupos.** ¿El grupo persistido sustituye al organizador `teacher_school_spaces`? Ese organizador devuelve escuelas ficticias, como «Benito Juárez», a cuentas reales sin datos. ¿O conviven, enlazados por una clave? Esta spec no lo toca. Unirlos sería la refactorización autorizada y afectaría a `agent_chat_channel` y `curricular_profile`, que usan sus IDs de texto.
- **P2 · Modo «Datos de ejemplo» en producción.** ¿Se ofrece a cuentas reales con la franja visible o sólo en el build de pruebas? ¿Y la tarjeta simulada de importar planeación, que hoy inventa proyectos, se muestra en modo real o sólo en ejemplo?
- **P3 · Purga programada de USAER/BAP.** La purga dentro de la transacción no cubre grupos que nadie abre. ¿Se autoriza un job diario, que hoy no existe porque B1 no añade cron, o basta con la ejecución manual del comando? También falta fijar la zona horaria del «día siguiente»; se propone `America/Mexico_City` por ámbito.
- **P4 · Retención y borrado.** No hay borrado de grupos, alumnos ni cuenta, y el historial crece sin límite. Falta decidir:
  - cuánto se conserva un ciclo archivado;
  - si la docente puede borrar un grupo o un alumno dado de alta por error;
  - qué ocurre al cerrar la cuenta.
- **P5 · Corrección de alumnos.** La interfaz no permite renombrar ni anular un alta equivocada. ¿Se añaden `student.rename` y `student.void` (sin borrar su historial)?
- **P6 · Archivar el ciclo.** ¿Es reversible? ¿Exige que haya pasado la fecha de fin? Un archivo borra USAER/BAP de inmediato.
- **P7 · Historial de tarjetas de Luna.** Los datos sobreviven a la recarga, pero las tarjetas del chat no. ¿Se guardan dentro de la conversación de 0014 o basta con las vistas?
