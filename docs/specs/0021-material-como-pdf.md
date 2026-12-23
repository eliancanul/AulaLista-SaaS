# Spec 0021 · El material terminado es un PDF en Documentos

Estado: aprobada por el responsable de producto el 22 de diciembre de 2026. Completa la primera de las
siguientes entregas de la [spec 0020](0020-inicio-y-escuela.md).

## Regla

Luna nunca entrega un material terminado como texto del chat. Planeaciones, ejercicios, exámenes,
memoramas, avisos y similares llegan como PDF ya guardado en Documentos; el chat muestra un mensaje
breve y una tarjeta con «Abrir» y «Descargar». Las dudas, ideas y explicaciones siguen siendo
conversación.

## Contrato

1. El modelo responde con `{mensaje, documento}`; `documento` es `null` o `{titulo, contenido}` en
   Markdown. Si escribe un material largo con título dentro de `mensaje`, el servidor lo entrega igual
   como documento.
2. El PDF se compone fuera de la transacción y se guarda en la misma confirmación que el turno. Si no
   se puede componer, el turno falla con `document_render_error`, sin respuesta ni documento.
3. El id del documento se deriva de la operación del turno: repetirla no crea otro. Un turno enrutado a
   una materia comparte documento con su copia en ese canal.
4. El contenido vive sólo en Documentos (`extracted_text` guarda el Markdown de origen). Los dos últimos
   materiales del historial van completos al modelo para poder corregirlos. Eliminar el documento borra
   ese contenido, y tampoco llega ya al modelo.
5. `GET /scopes/{scope_id}/documents/{doc_id}/file` devuelve el archivo original: 404 si es ajeno y 410 si
   se eliminó. Sólo el PDF se abre en el navegador; lo demás se descarga.
6. Los turnos anteriores conservan su texto y ofrecen «Abrir PDF».

## Límites

- Sin migración: usa las tablas de documentos y de turnos existentes.
- La salida llega a 8 192 tokens. Un material más largo falla con un aviso que sugiere pedirlo por partes.
- Las plantillas con tablas, iconos e imágenes por tipo de material son otra entrega.
