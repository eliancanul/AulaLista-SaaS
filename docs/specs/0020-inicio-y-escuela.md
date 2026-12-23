# Spec 0020 · Dos destinos: Inicio y Escuela

Estado: aprobada por el responsable de producto el 22 de diciembre de 2026, con las pantallas de
[`mockups/0020`](mockups/0020). Sustituye la navegación lateral de la
[spec 0017](0017-rediseno-barro.md); conserva sus materiales, tipografía y tema.

## Regla

Mientras menos pantallas, mejor. El docente pide en el compositor y encuentra el papeleo en un solo
lugar.

| Destino | Contiene |
| --- | --- |
| **Inicio** | Compositor, selector de escuela y grupo, y «Lo que sigue». |
| **Escuela** | Entrega del mes, documentos y «Lista y calificaciones». |

La cuenta (escuelas y grupos, ciclo, impresora, plan, apariencia, soporte y cierre de sesión) se abre
desde el avatar.

## Contrato de la navegación

1. La barra superior tiene exactamente dos destinos. No hay menú lateral ni cajón en celular.
2. Bitácora, Alumnos, Evaluar, Entrega del mes, Documentos, Planeación y Anexos siguen existiendo como
   detalle: se abren desde Escuela, conservan encendido ese destino y muestran «Volver a Escuela».
3. El grupo activo se cambia en el compositor o en el encabezado de Escuela. Es el mismo control y el
   mismo estado. Los grupos se listan por escuela.
4. «Lo que sigue» sólo lista lo pendiente. Sin datos reales, no inventa pasos.
5. El borrador del compositor se conserva al ir a Escuela y volver.
6. El Inicio saluda y pregunta; retira la fecha con trimestre, las sugerencias fijas y el avatar grande.
7. Antes de la primera carga del grupo, o si falla, no se muestran sus conteos ni estados: se dice que
   está cargando o se ofrece reintentar. «Asistencia» sólo está lista si se pasó lista cada día de clase.
8. Los turnos que Luna resuelve en la interfaz pertenecen a su grupo: no se muestran, reintentan ni
   deshacen en otro.
9. A 320 px de ancho los dos destinos, el menú del chat y la cuenta se pueden pulsar.
10. `?menu=original` conserva el menú anterior para las pruebas existentes. `?menu=riel` se retira.

## Siguientes entregas

Cada una tiene su propio issue y PR; esta entrega no las declara hechas.

- Los productos (planeaciones y materiales) se entregan como PDF guardado en Documentos, nunca como
  texto en el chat.
- Un modelo decide la acción del grupo; el sistema valida, guarda y permite deshacer. Hasta entonces,
  Escuela ofrece «Revisar entrega» en lugar de «Completar con Luna».
- Importar una planeación y extraer sus proyectos, con aviso previo de que consume créditos. Hasta
  entonces, el compositor no ofrece subir archivos.
