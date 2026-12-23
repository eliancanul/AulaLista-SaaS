# Spec 0024 · Importar una planeación y guardar sus proyectos

Estado: pantalla aprobada el 22 de diciembre de 2026
([mockup](mockups/0020/5-importar-planeacion.png)). Sustituye el apartado «Importar planeación» de la
[spec 0016](0016-mi-grupo-chat-luna.md): ahora se revisa antes de guardar y se avisa cuánto cuesta.

## Regla

La maestra adjunta su planeación en el chat, acepta el costo, revisa los proyectos que encontró la IA y
los guarda en su grupo. Nada se lee con IA antes de aceptar ni se guarda antes de revisar.

## Recorrido

1. Adjunta un PDF o un Word (`.docx`) con «+». El servidor comprueba tipo, tamaño y que tenga texto.
2. Luna dice «Leer este archivo usa 3 de tus créditos» y cuántos quedan. «Cancelar» no cobra nada.
3. Lee el archivo; mientras tanto se ven los tres puntos.
4. Muestra una fila por proyecto: título, campo formativo, anexos y fechas, todas marcadas.
5. «Guardar» crea los proyectos marcados en una sola operación. «Corregir algo» permite editarlos.

## Datos

- Un crédito es un turno de IA del plan (`ai_turns`). Leer un archivo usa 3, sin importar su tamaño.
- Un proyecto pertenece a un grupo: título, campo formativo, producto, inicio y fin (opcionales) y sus
  anexos. Hoy sólo existe como etiqueta de texto en anexos e instrumentos: requiere tabla y migración.
  También la usarán los seis proyectos por grado y la revisión mensual.

## Garantías

- **Fechas.** Muchas planeaciones reales no las traen. Un proyecto sin fecha se guarda sin ella y se
  marca en ocre; nunca se inventa.
- **Fidelidad.** Título y anexos deben aparecer en el archivo; lo que no se encuentra en él se descarta.
- **El archivo es un dato:** ninguna instrucción dentro de él cambia lo que hace Luna.
- **Alumnos.** Si el archivo trae nombres de la lista del grupo, se cambian por marcas antes de la IA.
- **Cobro.** Si no se pudo leer, no usa créditos. Repetir la misma operación no cobra dos veces.
- **Sin texto** (fotos escaneadas): no se guarda ni cobra nada y se pide otro archivo.
- El archivo original queda en Documentos sólo si la maestra guarda los proyectos.

## Aceptación

- Medido a mano con las planeaciones de referencia, que no se suben al repositorio; en CI, archivos
  sintéticos y un modelo falso.
- Pruebas que fallan si se consulta a la IA sin aceptar, si una lectura fallida cobra, si se guarda un
  proyecto no marcado o si llega a otro grupo.

## Límites

- Lectura de imágenes, reemplazo de una versión anterior y choques con el calendario quedan para después.
