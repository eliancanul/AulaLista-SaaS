# Spec 0023 · Luna decide con IA qué acción pide la docente

Estado: dirección aprobada por el responsable de producto el 22 de diciembre de 2026. Sustituye las
reglas de texto de la [spec 0016](0016-mi-grupo-chat-luna.md) (`matchesLunaRule`) como forma de entender
el mensaje. Las tarjetas, lo que guardan y cómo se deshace no cambian.

## Regla

El modelo sólo decide qué se pide. El sistema valida, guarda, muestra la tarjeta y permite corregir.
«Hoy no llegó la Regina, anda mala» registra la falta igual que «faltó Regina».

## Recorrido

1. Al enviar un mensaje con grupo activo, `POST /scopes/{scope_id}/groups/{group_id}/decision` recibe el
   texto y la fecha local.
2. El servidor cambia los nombres de la lista del grupo por su número (`#12`; `#1|#26` si coinciden
   varios) y consulta al modelo con las acciones de la tabla.
3. La respuesta es una acción validada, o ninguna.
4. Con acción, la web la ejecuta sobre el repositorio del grupo y muestra su tarjeta, en una sola
   operación que se puede deshacer. Sin acción, el mensaje sigue a Luna como conversación o material.

| Acción | Datos |
|---|---|
| Asistencia | Alumnos, o todos menos algunos; falta, retardo o presente; fecha |
| Anexo | Número, alumnos, cumplió o no |
| Participación | Alumnos y cantidad |
| Conducta | Alumnos y qué pasó, con las palabras de la docente |
| Calificar | Rúbrica, cotejo o escala, y producto |
| Consultar faltas | Ninguno |
| Ficha de grupo | Momento |
| Informe de rezago | Periodo |
| Impresora | Copias u hora |

## Garantías

- **Nombres.** La lista del grupo no sale hacia el modelo. Un nombre que no está en ella viaja como lo
  escribió la docente, igual que hoy en el chat. Datos como USAER/BAP nunca se incluyen.
- **Validación.** Números de lista, anexo, fecha y tipos se comprueban contra el grupo guardado. Una
  acción inválida no guarda nada: Luna dice qué no encontró.
- **Ambigüedad.** Se conserva la decisión 9 de la 0016: se aplica la mejor opción, en ocre y con
  «Cambiar alumno». No se pregunta.
- **Sin red o sin IA.** Las reglas de texto actuales quedan como respaldo; Luna sigue marcando faltas.
- **Costo.** Cada consulta ronda 0.0001 USD, se registra y cuenta en el tope del ámbito. Al agotarse,
  se usa el respaldo.
- **Repetir** el envío con la misma clave no vuelve a cobrar ni aplica dos veces.
- El texto de la docente se trata como datos: ninguna frase puede ejecutar algo fuera de la tabla.

## Aceptación

- Un conjunto fijo de frases reales en español de México acierta al menos 17 de 18 con el modelo real,
  medido a mano antes de integrar; en CI se usa un proveedor falso.
- Pruebas que fallan si sale un nombre de la lista, si se acepta un alumno de otro grupo, si una acción
  inválida guarda algo o si el respaldo deja de funcionar.
- Un mensaje de conversación o de material llega al chat una sola vez.

## Límites

- Una acción por mensaje. «Faltó Ana y Beto llegó tarde» usa la lista de la misma acción o el respaldo;
  varias acciones distintas a la vez quedan para después.
- Importar planeaciones, proyectos y plantillas son entregas aparte.
