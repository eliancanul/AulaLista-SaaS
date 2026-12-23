# Spec 0023 · Luna decide con IA qué acción pide la docente

Estado: dirección aprobada por el responsable de producto el 22 de diciembre de 2026. Sustituye las
reglas de texto de la [spec 0016](0016-mi-grupo-chat-luna.md) (`matchesLunaRule`) como forma de entender
el mensaje. Las tarjetas, lo que guardan y cómo se deshace no cambian.

## Regla

El modelo sólo decide qué se pide. El sistema valida, guarda, muestra la tarjeta y permite corregir.
«Hoy no llegó la Regina, anda mala» registra la falta igual que «faltó Regina».

## Recorrido

1. Al enviar un mensaje con grupo activo, la web cambia los nombres de la lista por marcas («faltó [A1]»)
   y manda ese texto con la fecha local a `POST /scopes/{scope_id}/groups/{group_id}/decision`. Mientras
   tanto se ven los tres puntos.
2. El servidor consulta al modelo con las acciones de la tabla y devuelve una acción validada, o ninguna.
3. Con acción, la web la comprueba contra el grupo, la ejecuta en una sola operación que se puede
   corregir y muestra su tarjeta. Sin acción, el mensaje sigue a Luna como conversación o material.
4. Si la docente cambió de grupo mientras Luna decidía, no se guarda nada y el mensaje se conserva.

| Acción | Datos |
|---|---|
| Asistencia | Alumnos, o todo el grupo presente; falta, retardo o presente; fecha |
| Anexo | Número, alumnos, entregaron o no |
| Calificar | Rúbrica, cotejo o escala, y producto |
| Consultar faltas | Ninguno |
| Ficha de grupo | Momento |
| Informe de rezago | Periodo |
| Impresora | Copias u hora |
| Fuera de alcance | Enviar mensajes a familias o convertir niveles en calificación: Luna explica por qué no |

Participación y conducta aún no tienen tarjeta en el chat; se agregan con ella en una entrega aparte.

## Garantías

- **Nombres.** Para decidir, ningún nombre de la lista sale del navegador, tampoco el de quien ya se dio
  de baja. Un nombre que no está en ella (un apodo, por ejemplo) viaja como lo escribió la docente. Si el
  mensaje resulta ser conversación, llega a Luna con las palabras de la docente, como hasta ahora. Datos como USAER/BAP nunca se incluyen.
- **Validación.** Alumnos, anexo, fecha e instrumento se comprueban contra el grupo guardado. Si algo no
  existe, no se guarda nada: Luna dice qué no encontró. Una acción que no cumple el contrato se trata
  como conversación.
- **Ambigüedad.** Se conserva la decisión 9 de la 0016: se aplica la mejor opción, en ocre y con
  «Cambiar alumno». No se pregunta.
- **Sin red o sin IA.** Las reglas de texto actuales quedan como respaldo; Luna sigue marcando faltas.
  Un anexo sin nombres sólo se da por entregado a todos si la frase lo dice completa («todos hicieron el
  anexo 14») o sólo lo abre («anexo 14»); lo demás se pregunta.
- **Costo.** Cada consulta ronda 0.0001 USD, se registra en `usage_ledger_event` (`ai_decision`) y cuenta en
  el tope del ámbito junto con el chat, también si la respuesta no sirvió. Al agotarse, se usa el respaldo.
- **Repetir** el envío con la misma clave se rechaza (409): no vuelve a cobrar ni aplica dos veces.
- **Qué se conserva.** Sólo el tipo de acción y su costo; nunca el mensaje ni los nombres que escribió.
- **Números.** Un número de lista o de anexo sólo vale si la docente lo escribió. Un anexo escrito que aún no
  existe se crea al decir quién no lo entregó, como hasta ahora.
- **«Todos».** Marcar al grupo entero exige reconocer la frase completa («vinieron todos», «no faltó
  nadie»). Con una excepción, un subgrupo o una palabra desconocida, el mensaje sigue como conversación.
  En «todo en sí, menos…» no se califica a nadie si la excepción no es clara.
- **El grupo y alguien.** «Todos vinieron menos Regina» se lee completo con una gramática cerrada
  (`luna/groupPhrase.ts`), con y sin IA. De esa persona sólo se guarda lo que la frase dice de ella; si al resto le pasó lo
  mismo, tampoco se guarda, porque quedaría como presente. Una palabra desconocida, dos días distintos o un sujeto dudoso
  se preguntan. Sin IA sólo se anota hoy: si la frase dice «ayer» o «el lunes», se avisa y no se guarda. También cuentan como grupo una parte («medio salón», «bastantes», «once») y alguien sin nombre
  («y otro niño», «y su hermano»). Se reconocen con una lista de palabras: si una expresión no está en ella, la frase se trata como las que
  sólo hablan de alumnos nombrados, que no pasan por esta lectura completa.
- El texto de la docente se trata como datos: ninguna frase puede ejecutar algo fuera de la tabla.

## Aceptación

- Un conjunto fijo de frases reales en español de México acierta al menos 17 de 18 con el modelo real,
  medido a mano antes de integrar; en CI se usa un proveedor falso.
- Pruebas que fallan si sale un nombre de la lista, si se acepta un alumno de otro grupo, si una acción
  inválida guarda algo o si el respaldo deja de funcionar.
- Un mensaje de conversación o de material llega al chat una sola vez.

## Límites

- Una acción por mensaje. Con «Faltó Ana y Beto llegó tarde» se anota una y Luna dice a quién dejó fuera;
  varias acciones distintas a la vez quedan para después.
- Importar planeaciones, proyectos y plantillas son entregas aparte.
