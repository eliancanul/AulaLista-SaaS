# 0016 · «Mi grupo» conversacional con Luna

Estado: contrato de producto y UX. Issues: #151 tarjeta base, #152 asistencia y anexos, #153 instrumentos, #154 consultas y ajustes, #158 ciclo escolar, #159 datos de alumnos, #160 ficha de grupo, #161 informe de rezago, #162 documentos sin marca; #155 resolvió el resguardo de USAER/BAP. No hay código todavía.
Mockups: [componentes en el chat](mockups/rediseno-acenta/barro/chat/) (14 pantallas) y [pantallas «Barro»](mockups/rediseno-acenta/barro/oscuro/). Todos los datos son ficticios.
Lenguaje visual: [0017](0017-rediseno-barro.md). Prototipo base: PR #148 (`proto/mi-grupo`).

## Idea

La docente le pide todo a Luna en el chat, incluida la configuración. Luna responde con la herramienta que hace falta, dentro de la conversación:

- lista de asistencia;
- anexos del día;
- importación de planeación;
- calificación con instrumento;
- ficha de grupo;
- informe de rezago;
- consultas;
- cambios de ajustes.

Cada herramienta aparece como una tarjeta que muestra qué entendió Luna, se guarda sola y se corrige de un toque.

## Decisiones

### 2026-12-05

1. **Luna simulada en el prototipo.**
   - Reconoce frases por reglas, como «faltaron…» o «el anexo 10 no lo hicieron…», sin llamar a ningún modelo.
   - El modelo real llegará cuando se levante la pausa de IA por costo.
2. **Los instrumentos siguen el formato de las planeaciones de la docente.** Esto reemplaza la rúbrica de 3 niveles del handoff.
   - **Rúbrica de 4 niveles:** Muy bien 4, Bien 3, Regular 2 e Insuficiente 1. Los criterios son libres y van por producto.
   - **Lista de cotejo:** Sí 1 y No 0.
   - **Escala valorativa:** Siempre, Casi siempre, Algunas veces y Requiere apoyo.
   - Cada instrumento se liga a su proyecto y a su campo formativo.
3. **Datos del alumno para la ficha de grupo de zona.**
   - Sexo.
   - Si es repetidor.
   - Si recibe apoyo de USAER o tiene BAP. Es un dato sensible; su resguardo está en la decisión 8.
   - Si escribe su nombre correctamente.
   - Nivel de escritura, de presilábico a alfabético convencional.
   - Puntajes SISAT de lectura, producción de textos, cálculo mental y expresión oral.
4. **El menú lateral conserva Bitácora, Evaluar y Entrega del mes.** Las tarjetas del chat abren esas mismas vistas.

### 2026-12-06

5. **Lo que registra Luna se guarda solo y se corrige en la misma tarjeta.**
   - Aplica [ADR 0002](../adr/0002-ux-interpretacion-automatica.md): no hay borradores ni botón «Guardar» en asistencia, anexos, instrumentos ni planeación importada.
   - La tarjeta aparece guardada, con la hora.
   - Si la tarjeta tiene controles (asistencia, anexos e instrumentos), se corrige tocándolos y no lleva «Deshacer».
   - «Deshacer» queda solo donde no hay controles: una corrección hecha por chat y la planeación importada.
   - Los ajustes tampoco piden confirmar (decisión 9).
6. **Sin conexión, las marcas esperan solo en memoria.**
   - Se respeta [0015](0015-workspace-navigation.md): nada privado va a URL, history ni almacenamiento del navegador.
   - Si la docente cierra la pestaña antes de que vuelva la red, lo pendiente se pierde, y la tarjeta lo advierte.
7. **La calificación la pone la docente.**
   - Los niveles 1–4 de la rúbrica no se convierten a la escala 5–10.
   - La ficha de zona muestra el promedio de niveles solo como apoyo.
   - La calificación por campo formativo y trimestre la escribe la docente.
8. **Resguardo de USAER/BAP** ([#155](https://github.com/eliancanul/AulaLista-SaaS/issues/155)).
   - Lo ve solo la cuenta propietaria.
   - No exige consentimiento.
   - Se borra al terminar el ciclo escolar: el día siguiente a la fecha de fin del ciclo configurado. Los demás datos del alumno no cambian.

9. **Luna decide y la docente corrige** (decisión del propietario, 2026-12-06).
   - Cuando hay que elegir, Luna aplica su mejor opción sin pedir confirmación. Esto incluye un nombre ambiguo, una fecha dudosa, un choque con el calendario y un cambio de ajustes. Sigue la regla de [ADR 0002](../adr/0002-ux-interpretacion-automatica.md): cero preguntas por defecto.
   - Cada opción que Luna aplicó se marca en ocre y lleva un botón para cambiarla: «Cambiar día», «Cambiar alumno» o «Revertir».
   - No hay botones «Sí», «Aplicar cambios» ni «Cancelar», y nada espera una respuesta.
   - Lo que la docente no pidió no se ejecuta solo, solo se ofrece. Por ejemplo, un borrador después de una consulta.

## Contrato de la tarjeta

Mockup: [00 · anatomía y estados](mockups/rediseno-acenta/barro/chat/00-anatomia-y-estados.png).

### Anatomía

1. **Encabezado.** Herramienta, grupo, fecha y estado («Guardado · 8:14», «Pendiente de enviar», «Solo consulta» o «Sugerencia aplicada»).
2. **Cuerpo.** Solo las excepciones que dijo la docente. El resto se resume en una línea que se puede abrir, como «y 27 presentes».
3. **Señales.** Lo que conviene atender aparece junto al nombre, como «3.ª falta en diciembre», y no en otro mensaje.
4. **Pie.** Contiene «Abrir en …», la acción secundaria que abre la vista completa. «Deshacer» aparece aquí solo en tarjetas sin controles (decisión 5).

### Estados

| Estado | Cuándo | Qué ve la docente |
|---|---|---|
| Guardado | Luna registró algo | Hora. Los controles de la tarjeta siguen activos para corregir. Al llegar otro mensaje, la tarjeta se encoge a una línea. |
| Corregido | Una corrección por chat | El valor anterior tachado, el nuevo y «Deshacer». |
| Reemplazado | Una tarjeta anterior quedó corregida | Atenuada, con la etiqueta «Versión anterior · ver abajo». |
| Pendiente de enviar | Falla la red | Las marcas siguen en la tarjeta, hay reintento automático y «Reintentar ahora». Aviso de no cerrar la pestaña. |
| Sugerencia aplicada | Luna eligió entre opciones: nombre ambiguo, fecha o ajuste | Lo elegido marcado en ocre, el valor anterior si lo hay y un botón para cambiarlo. Ya está guardado. |
| Solo consulta | Una pregunta | Sin acción de guardar. Muestra la fuente de cada dato. |

### Reglas

- **Correcciones por chat.** Una frase como «Paula sí lo entregó» cambia solo ese dato, en la misma herramienta y día. La versión anterior se conserva según el versionado de [0001](0001-fundacion.md).
- **Corregir en la tarjeta.** Tocar un control cambia solo ese dato y se guarda al instante; la versión anterior se conserva como en una corrección por chat.
- **Deshacer.** Solo en tarjetas sin controles. Revierte exactamente el último cambio de esa tarjeta. Pasados 8 s, la corrección se pide por chat o en la vista completa.
- **Ambigüedad.** Si un nombre coincide con varios alumnos, Luna aplica al más probable según el contexto del día; por ejemplo, descarta a quien ya está marcado o faltó. Si el contexto no decide, aplica al primero por número de lista. Lo marca en ocre con «Cambiar alumno», que muestra a los demás candidatos. En los datos ficticios, «Sofía» coincide con N.º 3 y N.º 19.
- **Límites.** Si Luna no sabe hacer algo, lo dice y ofrece las herramientas que sí tiene. Nunca simula una acción que no hizo.
- **Documentos sin marca.** Lo que genera o imprime la docente (planeaciones, anexos, instrumentos, ficha, informe y el correo a la impresora) no menciona Acenta ni AulaLista: ni en el contenido, ni en encabezado o pie, ni en el título o metadatos del PDF, ni en el nombre del archivo. El documento es de la docente.
- **Envíos fuera de Acenta.** Luna no envía nada fuera de Acenta (mensajes a familias, WhatsApp o correo, salvo la impresora configurada).
- **Vista completa.** «Abrir en …» muestra la vista al lado del chat, con el mismo estado. El chat y el compositor siguen montados, como pide 0015.

## Herramientas

| Herramienta | Entrada típica | Comportamiento | Mockup |
|---|---|---|---|
| Asistencia | «Hoy faltaron Mateo, Ximena y Camila» | Registra las faltas dichas; los demás quedan presentes. Estados: Asistió, Faltó y Retardo. | chat/01, 02, 10, 13 |
| Anexos del día | «El anexo 10 no lo hicieron Diego y Paula» | Toma los anexos del cronograma. Los demás quedan como «cumplió» y quienes faltaron no cuentan. Ofrece seguir con el siguiente anexo. | chat/03, 04 |
| Rúbrica | «Califica el periódico mural» | Un alumno a la vez, con las teclas 1–4. Cada nivel se guarda al elegirlo. Quienes faltaron quedan para después. | chat/05 |
| Lista de cotejo | «Todo en sí, menos lo que te dicté» | Marca «Sí» por defecto solo si la docente lo pide. Las casillas se cambian de un toque. | chat/06 |
| Escala valorativa | «Trabajo en equipo de la rampa» | Funciona igual que la rúbrica, con los 4 grados de la escala. | Sin mockup propio |
| Consulta | «¿Quién lleva más faltas?» | Tarjeta de solo lectura con la fuente y el umbral de 80 %. Ofrece acciones de seguimiento como sugerencias. | chat/07 |
| Ajustes | «2 copias, a las 7» | Aplica el cambio al instante y muestra cada valor anterior y el nuevo, con «Revertir». Rige desde la siguiente impresión programada. | chat/08 |
| Importar planeación | Adjuntar PDF | Se guarda automáticamente en el ciclo, como pide ADR 0002, y queda editable. Una fila por proyecto. Las decisiones de Luna aparecen dentro del proyecto al que pertenecen, cada una con su botón para cambiarla. Escenarios abajo. | importar/01–08 |
| Ficha de grupo | «Arma la ficha de grupo» | Llena lo que ya está en la bitácora y pide en la misma tarjeta lo que falta. | oscuro/14 |
| Informe de rezago | «Informe de rezago de diciembre» | Narrativa con la fuente de cada dato. Lo desconocido queda marcado para que lo escriba la docente. | oscuro/16 |

### Importar planeación

Mockups: [importar/](mockups/rediseno-acenta/barro/importar/), fuente [`importar.html`](mockups/rediseno-acenta/barro/importar.html).

- **Anatomía.** Encabezado con periodo, días de clase e instrumentos. Una fila por proyecto: título, campo formativo y producto, fechas e instrumento. El proyecto en curso dice qué anexos tocan hoy. La semana día por día vive en Planeación, no en la tarjeta.
- **Señales en su fila.** Lo que Luna decidió y lo que falta aparece debajo del proyecto al que pertenece, no al final de la tarjeta.
- **«Deshacer»** revierte la importación completa, porque la tarjeta no tiene controles sobre los datos.

| Escenario | Qué hace Luna | Mockup |
|---|---|---|
| Sin dudas | Guarda y dice qué anexos tocan hoy. | importar/01 |
| Fecha dudosa | Guarda con su mejor opción y la marca con «Cambiar día». No pregunta. | importar/02 |
| Falta un instrumento | Guarda el proyecto sin él y ofrece «Adjuntar» o «Elegir en Evaluar». No lo inventa. | importar/03 |
| Choca con el calendario | Una fecha cae en un día sin clase del [ciclo](#ciclo-escolar): la mueve al día de clase anterior y la marca con «Cambiar día». No pregunta. | importar/04 |
| Nueva versión | Reemplaza la anterior y muestra solo lo que cambió. Los registros ya hechos no se tocan. | importar/05 |
| No se pudo leer | No guarda nada, dice qué sí encontró y pide otro archivo o escribir las fechas en Planeación. | importar/06 |
| Leyendo | Avance por archivo; los proyectos aparecen conforme se leen. La docente puede seguir escribiendo o cancelar. | importar/07 |
| Celular | Filas de dos líneas y controles de 44 px. | importar/08 |

Si hay varias decisiones, todas se aplican y se marcan en su proyecto, cada una con su botón.

### Entrada

- **Autocompletar nombres** ([chat/11](mockups/rediseno-acenta/barro/chat/11-autocompletar-nombres.png)).
  - Al escribir, el compositor sugiere alumnos del grupo y Tab inserta el elegido.
  - Los nombres que Luna reconoce quedan subrayados en el mensaje enviado.
  - Un nombre ambiguo se marca en ocre.
- **Botón +** ([chat/12](mockups/rediseno-acenta/barro/chat/12-menu-de-herramientas.png)). Abre la misma tarjeta que Luna mostraría, sin escribir nada. Las herramientas van agrupadas en Registrar hoy, Evaluar y Documentos.
- **Celular** ([chat/13](mockups/rediseno-acenta/barro/chat/13-celular.png)).
  - En el chat, la tarjeta es compacta: muestra solo a quienes faltaron.
  - «Revisar» la abre como hoja con controles de al menos 44 px.

## Ciclo escolar

Varias herramientas dependen del calendario del grupo: los anexos de hoy, los tres momentos de la ficha y el borrado de USAER/BAP. La docente lo configura en Ajustes › Ciclo escolar ([oscuro/17](mockups/rediseno-acenta/barro/oscuro/17-ciclo-escolar.png)):

- fecha de inicio y de fin del ciclo;
- los tres trimestres;
- días sin clase: CTE, vacaciones y festivos. Se marcan tocando el día.

Mover una fecha no borra registros: los registros de un día que deja de ser de clase se conservan y se muestran marcados. Sin fecha de fin configurada, USAER/BAP no se puede guardar.

## Luna simulada: frases mínimas

Las reglas reconocen, sin distinguir mayúsculas ni acentos:

- «faltaron / no vinieron / no vino {nombres}»;
- «{nombre} llegó tarde»;
- «{nombre} sí vino»;
- «el anexo {n} no lo hicieron {nombres}»;
- «{nombre} sí lo entregó»;
- «califica {producto}»;
- «lista de cotejo de {producto}»;
- «¿quién lleva más faltas?»;
- «{n} copias» y «a las {hora}»;
- «arma la ficha de grupo»;
- «informe de rezago».

Los nombres se resuelven solo contra la lista del grupo activo: nombre de pila, apellido o número de lista. Cualquier otra frase recibe la respuesta de límites.

## Requisitos tomados de los archivos de la docente

Solo se toma la estructura. Ningún nombre ni dato real entra al repositorio.

- **Planeación**
  - El cronograma asigna anexos numerados a cada día. Luna debe saber qué anexos tocan hoy.
  - Los días de repaso no tienen anexos nuevos.
  - Cada proyecto tiene su producto final y sus instrumentos.
- **Ficha de grupo**
  - Totales por sexo, repetidores y USAER/BAP.
  - Conteos por rangos de SISAT, libretas, asistencia (<60 %, 60–80 %, >80 %), conducta y nivel de escritura.
  - Calificaciones por campo formativo y trimestre, en rangos 5–6, 7–8 y 9–10. Las escribe la docente (decisión 7).
  - Alumnos en riesgo, con el apoyo que necesitan.
  - Fortalezas, áreas de oportunidad y acciones por dimensión: aprendizaje, contexto y enseñanza.
  - Se llena en tres momentos que se analizan en CTE: octubre–noviembre, abril–mayo y junio.
- **Informe de rezago**
  - Es una narrativa que agrupa a los alumnos según dónde está el rezago: lectura, escritura, matemáticas y socioemocional.
  - Incluye factores familiares y acciones de intervención.
  - Cada dato indica de dónde salió.

## Privacidad y accesibilidad

- USAER/BAP y los diagnósticos los ve solo la cuenta propietaria. No aparecen en tarjetas de consulta ni en documentos, salvo que la docente los agregue.
- USAER/BAP se borra al terminar el ciclo escolar (decisión 8).
- Accesibilidad:
  - Cada tarjeta nueva se anuncia con `aria-live="polite"`.
  - Teclas: ↵ ejecuta la acción principal, 1–4 eligen el nivel, Esc cierra la vista completa y Tab acepta el autocompletado.
  - Con movimiento reducido, las tarjetas aparecen con un fundido en vez de un resorte.

## Fuera de alcance

- Modelo de lenguaje real.
- Envío a familias o a otros servicios.
- Conversión automática de niveles a calificación.
- Persistencia sin conexión fuera de la pestaña.
- Documentos reales de docentes.
- Varios grupos en una misma conversación.

## Pendientes

- Validar con docentes:
  - si «Retardo» cuenta como asistencia;
  - si las faltas justificadas necesitan su propio estado;
  - si la ventana de 8 s para «Deshacer» es suficiente.
- Ajustar los mockups a la decisión 9: [chat/02](mockups/rediseno-acenta/barro/chat/02-nombre-ambiguo.png), [chat/08](mockups/rediseno-acenta/barro/chat/08-ajustes-con-confirmacion.png), [importar/02](mockups/rediseno-acenta/barro/importar/02-una-duda.png), [importar/04](mockups/rediseno-acenta/barro/importar/04-choca-con-el-calendario.png) y [oscuro/15](mockups/rediseno-acenta/barro/oscuro/15-importar-planeacion.png) todavía preguntan o piden confirmar. Manda esta spec.

## Verificación

- **Reglas de Luna simulada:** pruebas unitarias.
  - Cada frase mínima.
  - Nombres ambiguos.
  - Número de lista.
  - Acentos.
  - Frases fuera de regla.
- **Tarjeta base:** pruebas de componente.
  - Los seis estados.
  - Tocar un control de asistencia, anexos o instrumentos corrige ese dato y no muestra «Deshacer».
  - «Deshacer», en tarjetas sin controles, revierte exactamente un cambio.
  - Una corrección atenúa la tarjeta anterior.
  - Una sugerencia aplicada queda guardada sin ningún toque; su botón la cambia, y «Revertir» en ajustes restaura el valor anterior.
  - Ninguna tarjeta espera una respuesta: no hay «Sí», «Aplicar cambios» ni «Cancelar».
- **Importar planeación:** prueba de componente de cada escenario de importar/01–07.
  - Ninguna decisión pregunta; cada una queda marcada en su proyecto con su botón.
  - El archivo ilegible no guarda nada.
  - La nueva versión conserva los registros.
- **Sin conexión:** prueba de navegador.
  - Las marcas quedan en memoria y se reintentan.
  - Nada se escribe en `localStorage`, `sessionStorage`, URL ni history.
- **Persistencia:** PostgreSQL real verifica la versión anterior tras una corrección y la reversión de «Deshacer».
- **Documentos sin marca:** pruebas de los generadores e impresión: el texto, el título y metadatos del PDF, el nombre del archivo y el correo a la impresora no contienen «Acenta» ni «AulaLista».
- **USAER/BAP:** PostgreSQL real verifica que otra cuenta no puede leerlo y que se borra el día siguiente al fin del ciclo, también de las versiones anteriores.
- **Comprobación humana:** recorrido con datos ficticios en escritorio y en celular de 390 px.
