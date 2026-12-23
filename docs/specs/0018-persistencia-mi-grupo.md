# 0018 · Persistencia de «Mi grupo» y de «Escuelas y grupos»

Estado: contrato propuesto, 2026-12-06, con decisiones del propietario del mismo día. Las marcadas como «Decisión provisional» las tomó el coordinador y el propietario puede cambiarlas en la revisión. No hay código. PR #177.
Sustituye el almacén en memoria de [0016](0016-mi-grupo-chat-luna.md) y [0017](0017-rediseno-barro.md) y el organizador `teacher_school_spaces`. Conserva los contratos de producto y UX de 0016 y 0017.
Sigue los patrones de [0001](0001-fundacion.md) (ámbito, versiones y reintentos), [0005](0005-autenticacion-local.md) (sesión) y [0014](0014-private-chat.md) (recibos acotados).

## Problema

Hoy todo lo de «Mi grupo» vive en `MemoryGroupRepository` (`web/src/acenta/grupo/store.ts`), sembrado con `fixtures.ts`. Incluye alumnos, asistencia, anexos, instrumentos, ciclo escolar, ficha e informe.
Al recargar se pierde todo, y cualquier cuenta autenticada ve el mismo grupo ficticio.

A la vez, «Escuelas y grupos» vive en `teacher_school_spaces`:
- es un JSONB por ámbito, sin revisión;
- cuando está vacío, devuelve escuelas ficticias («Benito Juárez», «Miguel Hidalgo»);
- `agent_chat_channel` y `curricular_profile` lo referencian con IDs de texto.

El cambio de `attendanceTaken` y las filas `present` explícitas ([PR #172](https://github.com/eliancanul/AulaLista-SaaS/pull/172)) forma parte del contrato que se persiste.

## Resultado

Por ahora entra una sola cuenta real; en unos meses entrarán otras. Por eso el diseño es para un despliegue real con varias cuentas desde el primer corte.
Una docente nueva empieza sin datos. Crea su escuela y su grupo, configura el ciclo, da de alta a sus alumnos y pasa lista. Recarga, cierra sesión o entra desde otro dispositivo y encuentra lo mismo.
Otra cuenta no puede ver ni modificar nada de lo suyo. Una marca que no llegó al servidor sigue visible y se puede reintentar. La cuenta existente conserva sus escuelas, materias, conversaciones y perfiles curriculares.

## Decisiones

### Alcance

1. **Se persiste lo que captura la docente.**
   - Escuelas, grupos y materias, que sustituyen a `teacher_school_spaces`.
   - Ciclo escolar con trimestres y días sin clase.
   - Alumnos con su perfil, alta y baja.
   - Asistencia y días con lista cerrada.
   - Participación, conducta, anexos del cronograma y sus marcas.
   - Contenidos propios, instrumentos y calificaciones.
   - Adjuntos de planeación por mes y comentarios por alumno y trimestre.
   - Las partes manuales de la ficha de grupo por momento y del informe de rezago por periodo.
2. **Lo derivado se calcula al leer y nunca se guarda.** Esto incluye totales, porcentajes, conteos, trimestre o mes de un registro, cumplimiento de anexos, promedios de nivel, estado de la Entrega del mes y registros en días sin clase. Las funciones puras de `model.ts` siguen siendo la única implementación de esas reglas.
3. **El catálogo base de contenidos es código versionado**, con claves estables como `c-plantas`. La docente sólo agrega contenidos propios.
4. **Fuera de alcance:**
   - IA y Luna real.
   - Lectura real de planeaciones: la tarjeta de importar sigue siendo la simulación de 0016, sólo existe en el build de demostración (decisión 26) y no escribe.
   - Documentos reales y cobro.
   - Datos del repositorio anterior.
   - Sincronización en vivo entre pestañas: otra pestaña ve los cambios al recargar o al volver a enfocarse.
   - Los textos sugeridos `drafts` de los fixtures.
5. **Las tarjetas de Luna no se restauran al recargar.** *Decisión provisional.* Los datos sobreviven y las vistas completas los muestran. Restaurarlas dentro de la conversación de 0014 es un issue posterior.

### Propiedad y autorización

6. **Todo pertenece a un ámbito personal con propietario explícito.**
   - `school.scope_id` y `class_group.scope_id` son obligatorios.
   - Cada tabla hija repite `scope_id` con claves foráneas compuestas `(…_id, scope_id)`, como `source_version` en 0001.
   - Así PostgreSQL rechaza referencias entre ámbitos y entre grupos.
7. **Una sola autoridad: sesión → actor → ámbito propio.**
   - Cada operación llama a `authorize(session, actor, scope)` dentro de su transacción, después de leer el cuerpo (0005).
   - Sin configuración auth, las rutas privadas responden 401.
   - Ajeno e inexistente responden el mismo 404.
   - Las escrituras exigen Origin exacto y CSRF de sesión.
   - Las respuestas llevan `no-store`.
   - Runtime no tiene fixtures, actores de prueba ni escuelas por defecto.
8. **Actor, propietario y pagador siguen separados.** El historial registra `actor_id`, la propiedad es del ámbito y el plan no se consulta para leer ni escribir.
9. **Nada privado sale del servidor fuera del cuerpo de la respuesta** (0015 y 0017).
   - La URL del navegador, `history` y el almacenamiento del navegador no llevan IDs, nombres ni marcas.
   - Las rutas de la API llevan IDs opacos, como las existentes.
   - Los logs no registran cuerpos, nombres ni USAER/BAP.
10. **Límites por ámbito para varias cuentas:** 10 escuelas, 20 grupos, 60 alumnos por grupo y 30 materias por grupo. Cada consulta filtra por `scope_id` y cada tabla tiene un índice que empieza por él.

### Modelo de datos

11. **«Escuelas y grupos» pasa a tablas relacionales y `teacher_school_spaces` desaparece.** El grupo persistido es la única fuente de la cápsula de grupo, del menú de cuenta, de los canales de Luna y del currículo.

| Tabla | Clave y restricciones que hace cumplir PostgreSQL |
|---|---|
| `school` | PK `id`; `uq(id, scope_id)`; `name` de 1–120 caracteres sin NUL; `shift`, y `color` con forma `#rrggbb` en minúsculas; `created_at` ordena la lista. |
| `class_group` | PK `id`; `uq(id, scope_id)`; FK `(school_id, scope_id)`; `grade` de 1–40 caracteres; `name` de 0–40 caracteres; `revision > 0` como contador de cambios. |
| `group_subject` | PK `id`; FK `(group_id, scope_id)`; `uq(id, group_id, scope_id)` para las FK que exigen materia del mismo grupo; `name` de 1–60 caracteres; `active_topic` de 0–120 caracteres; `uq(group_id, position)`. |
| `workspace_selection` | PK `scope_id`. Guarda `active_group_id` y `active_subject_id` con FK compuesta y `ON DELETE SET NULL (columna)`, y `agent_mode` (`orchestrator` o `subject`). La materia activa es del grupo activo, y un trigger la anula cuando el grupo queda nulo. |
| `group_school_year` | PK `group_id`; `start_on <= end_on` si ambos existen; `status IN ('active','archived')`; `archived_at` obligatorio si está archivado. |
| `group_period` | PK `(group_id, n)`; `n BETWEEN 1 AND 3`; `start_on <= end_on`. La exclusión `EXCLUDE USING gist (group_id WITH =, daterange(start_on,end_on,'[]') WITH &&)` impide solapes y requiere `btree_gist`. |
| `group_non_class_day` | PK `(group_id, on_date)`; `reason IN ('cte','holiday','vacation')`. |
| `student` | PK `id`; `uq(group_id, list_number)`; `left_on > joined_on`; `voided_at` nulo salvo en un alta anulada; checks de dominio del perfil. |
| `student_sensitive` | PK `student_id`; `usaer_bap` de 1–500 caracteres; `expires_on` obligatorio. |
| `attendance_mark` | PK `(student_id, on_date)`; `status IN ('present','absent','late')`. |
| `attendance_day_closed` | PK `(group_id, on_date)`. |
| `participation` | PK `(student_id, on_date)`; `count BETWEEN 0 AND 999`. |
| `behavior_note` | PK `id`; `note` de 1–1000 caracteres. |
| `group_annex` | PK `id`; `title` de 1–200 caracteres; `drive_url` nulo o `https://`; `printable_annex_id` opcional con FK `(annex.id, scope_id)`. |
| `annex_mark` | PK `(annex_id, student_id)`; `done boolean NOT NULL`; `note` de 0–500 caracteres. |
| `custom_content` | PK `id`; `field` en los 4 campos; `title` de 1–200 caracteres. |
| `instrument` | PK `id`; `kind IN ('rubric','checklist','scale')`. |
| `instrument_item` | PK `(instrument_id, content_key)`; `uq(instrument_id, position)`; `content_key` es una clave del catálogo (`c-plantas`) o `custom:<uuid>` con `custom_content_id` y FK compuesta a un `custom_content` del mismo grupo. |
| `grade` | PK `(instrument_id, student_id, content_key)`; `score BETWEEN 0 AND 4`; un trigger exige `score <= 1` en listas de cotejo. |
| `planning_attachment` | PK `id`; `month` con forma `YYYY-MM`; `url` `https://`. |
| `student_period_comment` | PK `(student_id, period_n)`; texto de 0–4000 caracteres. |
| `ficha_moment` | PK `(group_id, moment)`; `payload` JSONB de hasta 32 KiB. |
| `rezago_report` | PK `(group_id, period_key)`; `payload` JSONB de hasta 32 KiB. |
| `group_operation` | PK `id` (= `Idempotency-Key`); `uq(scope_id, id)`; `fingerprint` hex de 64; `actor_id`; `kind`; `group_revision`; `undoes`. |
| `group_change` | PK `(operation_id, seq)`; `student_id` opcional con FK compuesta, para borrar las entradas de un alumno; `entity`, `key`, `before` y `after` en JSONB; un check rechaza claves `usaer_bap`/`usaerBap` a cualquier profundidad. |
| `maintenance_run` | PK `(job, local_date)`. Garantiza que la tarea diaria corre una vez por día. |

`agent_chat_channel` y `curricular_profile` cambian `school_id` y `subject_id` de texto por `group_id` y `group_subject_id` UUID con FK compuesta. El nombre `group_subject_id` evita chocar con la columna de texto `subject_id`, que convive hasta 0022. `channel_key` queda como `subject:{group}:{subject}` u `orchestrator:{group}`.

12. **Cada fila mutable tiene `revision int > 0`.** Todas las tablas hijas del grupo se borran en cascada desde `class_group`, y el grupo desde `school`.
13. **Lo que verifica la aplicación, con el grupo bloqueado:**
    - el alumno está inscrito y no anulado en la fecha;
    - las escrituras nuevas caen en día de clase;
    - la fecha no pasa de mañana en `America/Mexico_City`;
    - el trimestre queda dentro del ciclo;
    - el tipo de instrumento sólo cambia sin calificaciones;
    - las claves del catálogo existen;
    - el esquema de los JSONB es válido;
    - los límites de la decisión 10.

    El trimestre dentro del ciclo y la inscripción también tienen un *constraint trigger* diferido, para que una carrera no deje datos inválidos. Cada uno lee el ciclo o el alumno `FOR SHARE`, así que espera a quien mueve fechas y ve su valor confirmado. La inscripción se comprueba al escribir asistencia, participación, conducta, marcas de anexo y calificaciones; mover la baja después no invalida registros previos (decisión 14). Otros triggers hacen cumplir que un ciclo archivado no vuelve a activo y que el tipo de instrumento no cambia con calificaciones.
14. **Mover fechas del ciclo nunca borra registros** (0016). Lo que cae fuera se conserva y se marca al leer.
    - Dejar un trimestre fuera del ciclo responde 422 `period_outside_year`.
    - Las calificaciones de un contenido que se quita del instrumento quedan en `group_change` y se recuperan con Deshacer.
15. **USAER/BAP vive aparte** (0016, decisión 8).
    - `expires_on` es el día siguiente al fin del ciclo y un trigger lo recalcula al mover esa fecha.
    - Sin fecha de fin del ciclo, se rechaza con 422 `usaer_requires_end_date`.
    - Ninguna lectura devuelve una fila vencida, y cada transacción del grupo borra primero las suyas.
    - La tarea diaria (decisión 22) borra las de grupos que nadie abre.
    - Archivar el ciclo las borra en la misma transacción.
    - El historial sólo registra «USAER/BAP cambió», nunca el texto.
16. **Historial inmutable para la docente.**
    - `group_operation` y `group_change` rechazan UPDATE y DELETE por trigger, como en 0002/0012.
    - Las tablas vivas admiten DELETE sólo donde el contrato lo prevé, y el estado anterior queda en `group_change`: marca de anexo, calificación, día sin clase, contenido del instrumento, adjunto, marca de asistencia (cambiar a «Asistió» con la lista cerrada), lista cerrada (Deshacer) y USAER/BAP (vencimiento). Deshacer el alta de una nota, un anexo, un contenido o un instrumento necesitará su propio GRANT en #181/#189.
    - El historial no tiene FK en cascada hacia el grupo ni el alumno: borrarlos con historial sólo funciona desde las funciones de borrado.
    - El borrado por retención (decisión 21) es la única excepción. Pasa por funciones `SECURITY DEFINER` (`purge_group`, `purge_student`, `purge_scope_groups`), que son lo único con permiso para borrar el historial.
    - El rol runtime recibe sólo los GRANT de columnas y el `EXECUTE` de esas funciones, documentados en `docs/development.md`.

### Migración (expandir y luego contraer)

17. **`0020_escuelas_y_grupos` crea las tablas de la decisión 11 hasta `workspace_selection` y migra los datos existentes en una transacción, sin pérdida.**
    1. Por cada escuela del payload de `teacher_school_spaces` crea:
       - una `school` con nombre, turno y color;
       - un `class_group` con el `grade` guardado (por ejemplo «4.º A»);
       - sus materias, con `active_topic` y orden.

       La selección activa pasa a `workspace_selection`.
    2. Los canales y perfiles curriculares cuyo `school_id` no aparece en ningún payload guardado se materializan como escuela y grupo:
       - usa `school_name`, `grade`, `shift` y `subject_name` del canal;
       - si un perfil sólo tiene IDs, el ID de texto pasa a ser el nombre.

       - una materia que ya no está en el payload guardado pero tiene canal o perfil se añade al final de su grupo;
       - sin grado se usa «Sin grado», sin turno «Matutino», y un color que no es `#rgb` ni `#rrggbb` pasa al color por defecto.

       Esto conserva las conversaciones de una cuenta que usó las escuelas por defecto sin guardarlas. Esas escuelas quedan como datos reales de esa cuenta, que la docente puede renombrar o eliminar.
       `initials`, `gradeLong` y `lastSubjectId` no se migran: se derivan o son estado de la interfaz, y el payload sigue en `teacher_school_spaces` hasta 0022.
    3. `school_space_migration_map(scope_id, old_school_id, old_subject_id, group_id, subject_id)` registra cada correspondencia. `old_subject_id` nulo es la escuela completa: el canal orquestador y el perfil `__school__`.
    4. Con ese mapa se rellenan `group_id` y `subject_id` en `agent_chat_channel` y `curricular_profile` y se reescribe `channel_key`.
    5. La migración aborta, y no deja nada a medias, si alguna fila queda sin `group_id` (o un canal de materia sin materia), si dos claves nuevas chocan en `uq_agent_chat_scope_channel` o si una clave guardada no tiene la forma canónica de sus propios IDs de texto, porque entonces el downgrade no podría restaurarla exacta.
    6. Las columnas de texto no se modifican. El downgrade restaura `channel_key` desde el mapa y retira las columnas y tablas nuevas; aborta si un canal apunta a un grupo que no está en el mapa.

    Las escuelas por defecto dejan de existir en el código del backend (`default_school_spaces_payload`) y del frontend (`defaultSchools`). Una cuenta sin datos ve la incorporación de la decisión 27.
18. **`0021_mi_grupo` crea el resto de las tablas**, sus triggers y las funciones de borrado (sin `EXECUTE` para `PUBLIC`). No migra datos. Como en las migraciones anteriores, los GRANT del rol runtime no van en la migración, porque ella no crea el rol: se documentan en `docs/development.md` y los aplica la fixture `runtime_database`.
19. **`0022_retirar_school_spaces` contrae** cuando el frontend ya usa sólo la API nueva y la migración se verificó en el despliegue real: elimina `teacher_school_spaces`, las columnas de texto y el mapa.
20. **Antes de aplicar 0020 en el despliegue real hay un respaldo (`pg_dump`) y una comprobación de conteos.** Escuelas, materias, canales y perfiles deben coincidir antes y después. El paso se documenta en `deploy/README.md`. Las migraciones siguen corriendo en `preDeployCommand` o al arrancar el contenedor, nunca desde una solicitud.

### Borrado y retención

21. **Decisiones del propietario:**
    - **La docente puede eliminar un grupo, una escuela o un alumno**, con un diálogo de confirmación que nombra lo que se borra y avisa que no se puede deshacer.
      - Eliminar un grupo borra sus alumnos, registros, historial, canales de Luna y perfiles curriculares.
      - Eliminar una escuela borra sus grupos.
      - Eliminar un alumno borra sus filas, su USAER/BAP y sus entradas en `group_change`.
      - Es inmediato.
    - **Un ciclo archivado se conserva 1 año desde `archived_at` y luego la tarea diaria borra el grupo completo.**
    - **Cerrar la cuenta borra todo lo de esta spec** mediante `purge_scope_groups`.
    - **El historial de operaciones sigue la misma retención** que el grupo o alumno al que pertenece.
22. **Tarea diaria autorizada**, además de la purga en cada operación, en `America/Mexico_City`.
    - `POST /internal/maintenance/daily` se protege con `X-Maintenance-Cron-Secret` (`AULALISTA_MAINTENANCE_CRON_SECRET`), igual que el despacho de impresión existente.
    - Corre una vez por fecha local gracias a `INSERT … ON CONFLICT DO NOTHING` en `maintenance_run`. Purga USAER/BAP vencido y grupos archivados hace más de 1 año, y responde sólo conteos.
    - Para dispararla se reutiliza lo que ya funciona en el despliegue. El bucle de `AULALISTA_PRINT_POLLER_SECONDS` del proceso web también la llama, y como es idempotente, cada vuelta es barata.
    - Render Free se duerme, así que el cron externo que ya llama a `/internal/print-jobs/dispatch` (cron-job.org, [`deploy/README.md`](../../deploy/README.md)) suma una entrada cada hora a este endpoint.
    - No se añade un servicio Cron de Render ni infraestructura nueva. Sin secreto configurado, el endpoint responde 503.

### Contrato HTTP

23. **Recursos.** Todas las rutas son `/scopes/{scope}/…` y las escrituras llevan `Idempotency-Key` UUID.
    - **Escuelas, grupos y materias:**
      - `GET|POST /schools`, `PATCH|DELETE /schools/{school}`;
      - `GET|POST /groups`, `PATCH|DELETE /groups/{group}`;
      - `POST /groups/{group}/subjects`, `PATCH|DELETE …/subjects/{subject}`;
      - `PUT /workspace-selection`.

      Crear un grupo exige escuela, grado e inicio y fin del ciclo. `DELETE` exige `{"confirm": "<nombre exacto>"}` en el cuerpo.
    - **`GET /groups/{group}`:** el documento completo del ciclo con la forma de `GroupState`, sin `today` ni `drafts`. Incluye `attendance_taken`, la revisión del grupo y la de cada fila. Tiene un tope de 2 MiB (413 `group_too_large`).
    - **`POST /groups/{group}/operations`:** `{steps:[{type, …args, expected_revision?}]}`, todo o nada, como una sola operación. Responde 201 con `{operation_id, group_revision, changes:[{entity,key,revision,value|null}]}`.
    - **`GET …/operations/{operation}`** devuelve el mismo recibo. **`POST …/operations/{operation}/undo`** aplica el inverso registrado como una operación nueva.
24. **Los tipos de paso corresponden uno a uno con `GroupRepository`:**
    - `student.add`, `student.profile`, `student.rename`, `student.void`, `student.withdraw`;
    - `attendance.set`, `attendance.close`, `participation.bump`, `behavior.add`;
    - `annex.add`, `annex.mark`, `annex.mark_all_done`;
    - `school_year.bounds`, `period.set`, `non_class_day.set`, `school_year.archive`;
    - `instrument.create`, `instrument.update`, `instrument.toggle_content`, `content.add`, `grade.set`, `grade.fill_ungraded`;
    - `attachment.add`, `attachment.remove`, `comment.save`;
    - `ficha.set` y `rezago.set`, que cambian un campo por paso.

    Las entidades nuevas llevan un UUID generado por el cliente. `list_number` lo asigna el servidor.
    - **Renombrar y anular.** *Decisión provisional.* `student.rename` corrige el nombre con revisión. `student.void` marca un alta equivocada con `voided_at`: lo saca de listas y cálculos, conserva su historial y se revierte con Deshacer. Eliminar (decisión 21) es la acción permanente aparte.
    - **Archivar.** *Decisión provisional.* `school_year.archive` exige que la fecha de fin ya haya pasado (si no, 422 `year_not_ended`) y `confirm: true`. No es reversible y no admite Deshacer, porque purga USAER/BAP.
25. **Concurrencia, reintentos y errores.**
    - **Un control, una operación** ([ADR 0002](../adr/0002-ux-interpretacion-automatica.md)). No hay borradores ni «Guardar». Los textos se guardan al salir del campo o tras 800 ms sin escribir.
    - **Una tarjeta de Luna es una operación de varios pasos**, y su «Deshacer» revierte exactamente esa operación. `GroupRepository.restore(snapshot)` se sustituye por `undo(operationId)`.
    - **Revisión por fila.** Los pasos que sobrescriben envían `expected_revision`; 0 significa que la fila no existe. Una revisión obsoleta responde 409 `conflict` con el valor actual.
    - **Sin CAS donde no hace falta:** los pasos conmutativos y las altas, como `participation.bump`, `behavior.add`, `attendance.close` y los rellenos.
    - **Cada operación** bloquea `class_group FOR UPDATE` y escribe filas, recibo y cambios en una transacción breve.
    - **Undo** responde 409 `undo_conflict` si alguna fila afectada cambió después.
    - **Idempotencia** (0001): la huella es el SHA-256 del JSON canónico de `{group, steps}`. Misma clave y misma solicitud devuelve el mismo recibo. Misma clave con otra solicitud responde 409. Un fallo antes del commit no deja efectos.
    - **Errores:**

      | Código HTTP | `detail` |
      |---|---|
      | 401 | `unauthorized` |
      | 403 | `csrf_failed` |
      | 404 | `not_found` |
      | 409 | `conflict`, `undo_conflict` o `archived` |
      | 413 | `too_large` |
      | 422 | `invalid_request`, `not_class_day`, `not_enrolled`, `period_outside_year`, `usaer_requires_end_date`, `kind_locked`, `year_not_ended` o `confirmation_required` |
      | 503 | `unavailable` |

### Frontend

26. **El modo «Datos de ejemplo» no existe en producción.**
    - `MemoryGroupRepository`, `fixtures.ts`, los textos `drafts` y la simulación de importar sólo se cargan con un `import()` dinámico detrás de `import.meta.env.VITE_ACENTA_DEMO === "true"`.
    - `npm run build`, que usan `scripts/build-render.sh` y el `Dockerfile`, no define esa variable. Vite reemplaza la condición por `false` y Rollup elimina el fragmento.
    - `npm run build:demo` la define sólo para Playwright, Vitest y demostraciones locales, y su salida nunca se empaqueta.
    - `tests/check_web_artifact.py` comprueba que el bundle de la wheel no contiene marcadores de los fixtures ni la franja «Datos de ejemplo». Así la regla de AGENTS.md (actores y datos de prueba sólo en fixtures y overrides de test) la verifica la CI.
    - En el build de demostración, una franja fija dice «Datos de ejemplo · no se guardan» y nunca se llama a la API.
27. **Incorporación guiada «Barro» en 3 pasos (con soporte hasta 2 escuelas y carga local de lista).** Una cuenta autenticada sin grupos (fuera del build de demostración) ve en Luna y en las vistas de «Mi grupo» un asistente guiado de 3 pasos sin datos inventados (y mantiene un acceso directo a **Escuelas y grupos** para gestión manual):
    1. **Tu escuela y grupo (1 o 2 escuelas):** captura nombre de la escuela, turno (`Matutino`, `Vespertino` o `Tiempo completo`), grado y grupo, con opción discreta **`+ Agregar segunda escuela`** para doble plaza u otro turno. Al avanzar, persiste las 1 o 2 escuelas y sus grupos en PostgreSQL (`POST /schools` + `POST /groups`) sin duplicar al volver atrás o recargar.
    2. **Ciclo escolar y trimestres:** confirma o ajusta inicio, fin y los 3 trimestres editables (con barra visual de 3 segmentos) y los persiste en PostgreSQL (`school_year.bounds` + `period.set` 1, 2 y 3) en cada grupo configurado.
    3. **Lista de alumnos (por escuela, 100 % local):** si se configuraron 2 escuelas, muestra un selector por escuela para evitar mezclar listas. Permite arrastrar/elegir un archivo local (`.csv`, `.txt`) que se lee exclusivamente en el navegador —sin subir el archivo al servidor, descartando columnas sensibles como CURP, teléfono o correo y respetando el tope de 60 alumnos por grupo— o pegar/editar un nombre por línea. Al confirmar, envía los `student.add` en un solo lote atómico por grupo (`POST /groups/{id}/operations`) y entra directo al escritorio poblado; ofrece además **«Hacerlo después»** para no bloquear la entrada.

    Todo el estado del asistente vive únicamente en memoria (cero escritura en `localStorage`, `sessionStorage` ni URL). Luna no inventa datos y los diálogos de eliminar y archivar conservan sus confirmaciones exactas.
28. **`HttpGroupRepository` implementa la misma interfaz** con `load()` asíncrono, `undo(operationId)` y `saveState()`.
    - `snapshot()` sigue siendo síncrono sobre una copia local: cada método aplica el cambio de forma optimista, encola la operación y notifica.
    - `school-context.ts` pasa a leer escuelas, grupos y materias de la API nueva.
    - `runLunaCommand` agrupa los pasos de cada tarjeta, y `LunaTurn.undoSnapshot` pasa a ser `undoOperationId`.
29. **Cola de envío sólo en memoria** (0016, decisión 6). Cada operación conserva su `Idempotency-Key` en todos sus reintentos, y las operaciones sobre la misma fila salen en orden.

    | Respuesta | Qué hace la cola |
    |---|---|
    | Red caída o 5xx | Reintento con espera creciente; la tarjeta dice «Pendiente de enviar» y ofrece «Reintentar ahora». |
    | 401 | Pausa y pide iniciar sesión. Con la misma cuenta reenvía las mismas claves; con otra, el 404 deja las marcas como no guardadas. |
    | 409 | El control muestra el valor del servidor y, en ocre, el de la docente con «Usar el mío». |
    | 422 | El control conserva lo escrito con el error en texto. |

    Cambiar de grupo, o crear uno, con algo sin guardar primero intenta enviarlo. Si no se puede, avisa la causa (fallas de red, sesión vencida o cambios por revisar) y la docente elige quedarse, sin perder nada, o cambiar sin guardar (#221). No hay cola entre grupos.

    Con operaciones sin confirmar, `beforeunload` avisa. Nada se escribe en el almacenamiento del navegador. `today` es la fecha local del dispositivo.

## Verificación

- **PostgreSQL real**, con rol runtime y sin privilegios de dueño:
  - unicidades de asistencia, lista cerrada, marca de anexo y número de lista;
  - trimestres sin solape y dentro del ciclo;
  - FK compuestas que rechazan otro grupo o ámbito;
  - historial inmutable salvo mediante las funciones de borrado;
  - GRANT mínimos.
- **Migración 0020**, sobre una base en 0019 con:
  - un payload guardado;
  - una cuenta con canales y perfiles bajo las escuelas por defecto sin payload;
  - un perfil sólo con IDs;
  - un choque de `channel_key`.

  Se comprueba que no se pierden conversaciones, turnos ni perfiles, que los conteos coinciden, que el choque aborta todo y que el downgrade funciona. 0022 se prueba sobre el resultado de 0020.
- **Carreras con dos conexiones:**
  - misma revisión: una gana y la otra recibe 409;
  - dos `student.add`: números distintos;
  - dos `participation.bump`: suma 2;
  - misma clave en paralelo: un efecto;
  - Deshacer frente a una corrección posterior;
  - eliminar un grupo frente a una operación en curso.
- **Borrado y retención:**
  - eliminar grupo, escuela o alumno no deja filas ni historial;
  - el ciclo archivado se borra a los 366 días y no a los 364;
  - cerrar la cuenta deja cero filas del ámbito;
  - USAER/BAP no aparece el día siguiente al fin del ciclo en `America/Mexico_City`, también cerca de medianoche UTC;
  - la tarea diaria corre una vez por fecha aunque reciba llamadas concurrentes y responde 401/503 sin el secreto.
- **API:**
  - aislamiento de A y B en cada ruta, con el mismo 404;
  - 401 sin sesión;
  - CSRF;
  - replay y reutilización de clave;
  - lote atómico;
  - límites;
  - confirmación exigida;
  - ciclo archivado de sólo lectura;
  - archivar antes de la fecha de fin.
- **Frontend:**
  - `HttpGroupRepository` pasa el mismo conjunto de casos que el repo en memoria;
  - la cola ante red caída, 401, 409 y 422;
  - nada en URL, history ni almacenamiento;
  - el artefacto de producción sin fixtures.
- **Navegador (Chromium con PostgreSQL desechable):**
  - una cuenta vacía recorre la incorporación, pasa lista por Luna y Bitácora, recarga y ve lo mismo;
  - sin red: «Pendiente de enviar» y luego guardado;
  - aviso al cerrar;
  - eliminar con confirmación.
- **Comprobación humana:** recorrido en escritorio y en un celular de 390 px, y conteos de la migración en el despliegue real con su respaldo. Las pruebas sintéticas no acreditan un piloto.

## Issues propuestos (un PR cada uno)

1. **Migración 0020: escuelas, grupos y materias.** Crea las tablas, migra `teacher_school_spaces`, canales y perfiles con su mapa y aborta ante filas huérfanas. Depende de: nada.
2. **API de escuelas, grupos y materias, y retiro de las escuelas ficticias.** CRUD, selección activa, agent chat y currículo con UUID, y `school-context.ts` sobre la API. Depende de 1.
3. **Migración 0021: ciclo, alumnos, registros e historial.** Tablas, triggers, funciones de borrado y GRANT. Depende de 1.
4. **Documento del grupo y operaciones base.** Lectura, operaciones con idempotencia, recibo e historial. Incluye los pasos de alumnos (con renombrar y anular), los de ciclo (con archivar) y eliminar grupo, escuela o alumno. Depende de 2 y 3.
5. **Bitácora persistente.** Asistencia, lista cerrada, participación, conducta, anexos y marcas. Depende de 4.
6. **Evaluar y Entrega persistentes.** Contenidos, instrumentos, calificaciones, comentarios y adjuntos. Depende de 4.
7. **Ficha e informe persistentes.** `ficha.set` y `rezago.set` con esquema validado. Depende de 4.
8. **USAER/BAP y tarea diaria.** Tabla aparte, vencimiento, endpoint `/internal/maintenance/daily`, llamada desde el poller y retención de ciclos archivados. Depende de 4.
9. **Deshacer y lote atómico.** Ruta de undo, `undo_conflict` y carreras. Depende de 5 y 6.
10. **`HttpGroupRepository` y cola en memoria.** Depende de 4; incorpora 5–9 conforme existan.
11. **Build sin datos de ejemplo.** Import dinámico con `VITE_ACENTA_DEMO`, `build:demo` para las pruebas y comprobación en `check_web_artifact.py`. Depende de 10.
12. **Incorporación y diálogos.** Estado vacío, alta de escuela y grupo, y confirmaciones de eliminar y archivar, con sus mockups. Depende de 2 y 10.
13. **Luna sobre el repo HTTP.** Una operación por tarjeta y Deshacer por operación; ficha e informe guardan sus campos. Depende de 7, 9 y 10.
14. **Cierre de cuenta borra los datos de grupos.** Llama a `purge_scope_groups` y prueba que el ámbito queda en cero filas. Depende de 3; el cierre del resto de la cuenta es el pendiente P1.
15. **Despliegue de 0020 en la cuenta real.** Respaldo, conteos antes y después, cron horario de mantenimiento y `deploy/README.md`. Depende de 2 y 8, con autorización de despliegue.
16. **Migración 0022: retirar `teacher_school_spaces`.** Depende de 15 verificado en el despliegue real.
17. **Recorrido de recarga en navegador y documentación** de GRANT y límites. Depende de 12 y 13.
18. **Restaurar las tarjetas de Luna tras recargar**, bajo 0014 (decisión 5). Depende de 13; sin prioridad.

## Pendientes del propietario

- **P1 · Cierre del resto de la cuenta.** «Cerrar la cuenta borra todo» se aplica aquí a escuelas, grupos y su historial. Falta el flujo de cierre para conversaciones, documentos, anexos e impresión, y saber si algún registro de cobro (`usage_ledger_event`, `scope_subscription`) debe conservarse por obligación fiscal antes de borrarlo.
