# 0030 · El menú «+» le pide los materiales a Luna

Aprobada por el usuario el 23 de diciembre de 2026: [mockups/0030](mockups/0030). Sigue a [0029](0029-juegos-imprimibles.md).

## Problema

- En Inicio, el menú «+» se abre hacia arriba y se sale de la pantalla: a 1440×900 no se ven sus primeras opciones.
- Tiene once opciones en cuatro grupos, y «Ir a Anexos» lleva a un formulario que rellena plantillas genéricas.

## Qué cambia

1. El menú tiene dos grupos. **Pídeselo a Luna:** hoja de ejercicios, juego para repasar, lectura con preguntas, rúbrica o lista de cotejo, planeación. **Mi grupo:** pasar lista, registrar anexos y contexto; con una conversación abierta, Proyectos ocupa el lugar de contexto, que ya está en «Opciones del chat» (#268).
2. Una opción del primer grupo escribe la petición en el cuadro y deja seleccionado «[tema]» para escribir encima. No envía nada, y si ya había un mensaje pregunta antes de cambiarlo, como en Proyectos. No se puede enviar mientras quede «[tema]».
3. El menú siempre cabe en la pantalla: se abre hacia donde hay lugar y, si no alcanza, se desplaza por dentro.
4. En Anexos se retira el formulario de crear con plantillas. Los anexos guardados se siguen abriendo, editando e imprimiendo.
5. Lo que sale del menú se puede seguir haciendo: calificar y consultar faltas, desde Escuela o con una frase.

## Comprobado al construir

- Rúbrica, lista de cotejo y escala se califican en Escuela › Evaluar; las faltas del ciclo se consultan en Bitácora o con «¿Quién lleva más faltas?»; Anexos se abre desde Escuela.
- «Planear clase» abría el panel Herramientas, que sigue en Documentos. Ahí y en Anexos, elegir algo también escribe la petición para Luna en lugar de abrir la plantilla.
- «Importar planeación» sólo existe en la versión de demostración; se llega con la frase y el botón de su tarjeta.
- Una petición que no se ha tocado se cambia por otra sin preguntar.
- Si Luna está respondiendo, la petición elegida se escribe cuando termina, y se avisa.
- «Hazme una rúbrica para evaluar…» pide un material nuevo: ya no se toma como la orden de calificar uno guardado.

## Después

Documentos pide a Luna el material con el texto del documento, recortado a lo que cabe en un mensaje. El modo de proyectar un quiz queda sólo para los anexos guardados.
