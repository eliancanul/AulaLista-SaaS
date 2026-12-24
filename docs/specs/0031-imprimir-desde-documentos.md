# Spec 0031 · Imprimir desde Documentos, sin pantalla Anexos

Issue: [#267](https://github.com/eliancanul/AulaLista-SaaS/issues/267). Aprobado por el responsable de producto el 2026-12-24 con las imágenes de [mockups/267](mockups/267/).

![Imprimir en el celular](mockups/267/3-imprimir-cel.png)

## Decisiones

1. **La pantalla «Anexos» se retira para todos.** Sustituye la propuesta inicial del issue, que la conservaba para cuentas con fichas anteriores. «Anexos» de la Bitácora (cumplimiento por alumno) no cambia.
2. **Cada PDF de Documentos se puede imprimir**, sea de Luna o subido: copias (las guardadas en Impresora; una si es la hoja de respuestas), ahora o a una fecha. Word e imágenes no.
3. **Un envío dudoso no imprime dos veces**: repetir la misma petición usa la misma clave de idempotencia hasta que el servidor confirme el envío, aunque se cierre el panel. Recargar la página la olvida. Un envío de más de 2000 páginas se rechaza antes de copiar. Un PDF dañado o con contraseña falla, nunca figura como enviado.
4. **Eliminar un documento cancela sus impresiones programadas**, también las que se programaron desde Anexos.
5. **Las fichas anteriores pasan a Documentos** al abrir la lista: hoja y respuestas en PDF separados, una sola vez. Una eliminada no reaparece y la ficha original se conserva en la base.
6. **El chat no muestra** la revisión del contexto, tokens, costo ni modelo. El servidor los sigue registrando.

## Lo que se pierde

Corregir una ficha a mano, sus versiones y proyectar un cuestionario existían sólo en esa pantalla. Las correcciones se piden a Luna.

## Persistencia

`0023_imprimir_documentos` agrega `print_job.document_id` con FK compuesta por ámbito. El número 0022 sigue reservado (#193) y, cuando llegue, irá después de ésta.
