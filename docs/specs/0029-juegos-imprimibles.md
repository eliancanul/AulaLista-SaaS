# 0029 · Juegos imprimibles con contenido del tema

Continúa [0025](0025-material-concreto.md) y repite el modo de [0026](0026-hojas-con-dibujos.md) y [0027](0027-instrumentos-con-lista.md): la IA da datos, el código valida y dibuja. Propuesta visual: [mockups/0029](mockups/0029).

## Problema

Las herramientas «Bingo», «Memorama» y «Sopa de letras» de Anexos rellenan una plantilla fija: con pocos términos imprimen «Concepto 7» o «Síntesis». No sirven para jugar ni para repasar el tema.

## Qué recibe la docente

Pide el juego a Luna y encuentra un PDF en Documentos, listo para imprimir en blanco y negro.

- **Memorama:** de 5 a 10 pares para recortar (8 si no dice). Cada tarjeta es un dibujo del catálogo o un texto corto: dibujo y palabra, operación y resultado, palabra y significado.
- **Lotería** (también si pide «bingo»): tableros distintos, cuatro por hoja, y una hoja de cartas para cantar. En la carta va lo que se lee y, en chico, lo que hay que buscar en el tablero.
- **Sopa de letras:** de 6 a 8 pistas; cada respuesta se escribe y se busca. Una segunda página, «Respuestas · para la docente», marca dónde está cada palabra.

## Reglas

1. **Sólo si lo pide.** Las planeaciones no traen un juego automático. Preguntar por uno («¿cómo se juega…?») no lo ofrece.
2. **Ningún relleno.** Si faltan pares, cartas o pistas válidos se usa el reintento; nunca se completa con palabras genéricas ni ajenas al tema: con siete días hay siete pares. Desde 3.º no se pide «dibujo y su nombre».
3. **Un solo acierto posible.** Ninguna tarjeta o respuesta se repite en otra pareja; dos tarjetas iguales sí forman una («nariz» y «nariz»), como en el memorama clásico. Una letra sola va con algo que empieza con ella. En la lotería varias cartas pueden ir a la misma casilla (6 × 4 y 8 × 3), pero un tablero nunca la repite y debe haber al menos 9 distintas. Si una cara es una operación entre enteros (+, −, ×, ÷) y la otra un número, el código comprueba el resultado; en el memorama rechaza dos operaciones con el mismo.
4. **Tableros.** Uno por cada dos estudiantes, redondeado a hojas de cuatro; uno por estudiante si ella lo pide. Mínimo 4, máximo 40; sin lista, 12. No hay dos tableros con las mismas casillas, y toda casilla sale al menos en uno. Son de 3×3; con palabras largas, de 2×4 con casillas anchas; con pocas casillas distintas, de 2×3.
5. **La sopa se adapta.** En 1.º y 2.º: 8×8, sin diagonales, y las pistas pueden ser dibujos. Desde 3.º: 12×12 con diagonales. Crece hasta 10×10 y 14×14 si una palabra del tema lo pide («triángulo», «precipitación»). Nunca al revés. Cada respuesta aparece una sola vez; no se aceptan respuestas contenidas en otra. Una pista que no cumple se quita si quedan al menos 6. Los acentos se quitan en la cuadrícula y la Ñ se conserva. El relleno no forma groserías comunes.
6. **Mismo contenido, mismo juego.** El acomodo sale de los datos: descargar otra vez no lo cambia.
7. **Los límites de la hoja mandan.** Un texto que no cabe a un tamaño legible (14 px en tarjetas, 20 en tableros) se rechaza; nunca se corta. Todas las tarjetas de un juego usan el mismo tamaño de letra.
8. **Si no sale, se dice** y se entrega lo demás. Comparte con hojas e instrumento el único reintento, su tope de tiempo y de gasto; el reintento no borra lo que ya salió.
9. **Los nombres de estudiantes no van a la IA** ni al PDF; sólo se usa cuántos hay, y lo agrega el código.

## Datos

`documento.juego` (o `null`), unión cerrada por `tipo`. Una **cara** es `{dibujo}` del catálogo o `{texto}`.

- `memorama`: `titulo` (≤ 60), `instruccion` (≤ 140), `pares` [5–10] de `{a, b}`, con textos de unas 24 letras.
- `loteria`: `titulo`, `instruccion`, `cartas` [12–16] de `{cantar, casilla: cara}`, que se piden de 60 y 18 letras, `uno_por_estudiante` (sí o no).
- `sopa`: `titulo`, `pistas` [6–8] de `{pista: cara, respuesta}`, con la pista de unas 70 letras; la respuesta es una palabra de 3 a 8 letras en 1.º y 2.º, y de 3 a 12 desde 3.º.

Los largos se piden en las instrucciones y los comprueba la validación; no viajan en el esquema, porque ahí la API corta el texto a media frase. La validación tolera un poco más de lo que se pide (50 en el memorama, 90 y 24 en la lotería, 110 en la sopa y dos letras más por respuesta): decide si cabe. Los motivos de rechazo se dicen todos juntos, porque sólo hay un reintento.

## Entrega

Otro PDF del turno: «Memorama - …», «Lotería - …», «Sopa de letras - …». No cuenta para el límite de documentos ni cuesta más que el mensaje. Repetir la misma operación no lo duplica. En Documentos se lee un resumen del contenido, sin datos internos.

## Después

En otro corte, «Herramientas» dejará de abrir el formulario de plantillas y pondrá la petición en el cuadro de Luna, como los proyectos. Quiz para proyectar y adivinanzas quedan fuera de éste.

## Precisiones de la implementación

- Preguntar cómo se juega o qué es no lo ofrece; un juego recién entregado sigue abierto a correcciones. «Las fichas de la lotería» no pide además una hoja de trabajo; «una hoja con una sopa de letras y 5 sumas» puede querer las dos y se ofrecen ambas.
- Preescolar usa la sopa chica. Secundaria, multigrado y grado no reconocido, la grande.
- Una pista con dibujo vale en cualquier grado y su respuesta es el nombre del dibujo. La instrucción de la sopa la escribe el código.
- La sopa se lee a la derecha, hacia abajo y, desde 3.º, en diagonal (al menos una). «Una sola vez» y las groserías se revisan en las ocho direcciones.
- Dos operaciones de una misma pareja pueden dar igual («3 + 3» y «2 × 3»); entre parejas, no. Un texto tampoco puede nombrar el dibujo de otra tarjeta.
- Un familiar no se empareja con un cuarto ni un quehacer («mamá» y «cocina»): es arbitrario y encasilla.
- El juego va después del instrumento y antes de las hojas; un turno puede dejar hasta cinco PDF.
