# Spec 0022 · Panel derecho con pestañas y Luna escribiendo

Estado: aprobada por el responsable de producto el 22 de diciembre de 2026. Continúa las specs
[0020](0020-inicio-y-escuela.md) y [0021](0021-material-como-pdf.md); parte del mockup
[3 · Luna entrega PDF](mockups/0020/3-luna-entrega-pdf.png).

![Dos planeaciones abiertas en pestañas](mockups/0022/panel.png)

## Panel

1. Todo lo que se abre desde el chat o el composer aparece a la derecha, sin salir de la conversación:
   PDF, vistas del grupo («Abrir en Bitácora»), contexto y herramientas. Las tarjetas dinámicas siguen
   dentro del chat.
2. Cada cosa tiene su pestaña. Abrir algo ya abierto vuelve a su pestaña, sin duplicarla.
3. Cada pestaña se cierra con su ×, con Esc, con Supr o con el botón central del ratón. Con dos o más
   aparece «Cerrar todo». Al cerrar la última, el chat recupera su ancho.
4. El ancho se ajusta arrastrando el borde o con las flechas. Hasta 960 px de ancho, el panel cubre el chat.
5. Las vistas pertenecen a un grupo: al cambiar de grupo se ocultan y regresan con él. Los PDF permanecen.
6. Los PDF se dibujan en la página con pdf.js, cargado sólo al abrir el primero: el visor del navegador no
   funciona incrustado en teléfonos y tabletas. Cada página incluye su texto para lectores de pantalla.
7. Las pestañas viven en memoria: recargar la página las cierra. Los documentos siguen en Documentos.

## Al enviar un mensaje

1. El composer viaja del centro a su lugar de abajo.
2. El mensaje aparece enviado de inmediato y Luna muestra tres puntos animados, sin texto visible.
3. Si el envío falla, el mensaje vuelve al composer junto con el aviso.
4. Con movimiento reducido no hay desplazamientos: los puntos sólo cambian de intensidad.
