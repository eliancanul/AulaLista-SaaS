# 0026 · Hojas de trabajo con dibujos

Base aprobada el 23 de diciembre de 2026: [mockups/0025](mockups/0025), imágenes 3, 4 y 8 a 11. Desarrolla el punto 5 de la [spec 0025](0025-material-concreto.md).

## Quién hace qué

- **La IA elige** el tipo de ejercicio, las palabras, las cantidades y la situación.
- **El código dibuja y calcula:** dibujos, cantidades, orden revuelto, respuestas, renglones y hoja de respuestas. La IA nunca escribe una respuesta que se pueda calcular.
- Un dato que no cuadra (una sílaba que no forma la palabra, una fracción mayor que el entero, un dibujo fuera del catálogo) se rechaza; no se corrige en silencio ni se dibuja a medias.

## Reglas de la hoja

1. Carta, blanco y negro, línea negra. Se entiende fotocopiada: lo «coloreado» va rayado, no en gris.
2. Una sola regla de lectura por hoja y preguntas cortas. «Cada dibujo es un voto», sin mitades ni equivalencias. Lo pidió el usuario al ver la gráfica de 3.º.
3. En 1.º y 2.º: letra grande, consignas de diez palabras o menos, dibujo en cada reactivo y renglones dobles para escribir.
4. De uno a tres ejercicios (cuatro si son breves), de fácil a difícil. La hoja del alumno cabe en una página; si no cabe, se rechaza.
5. Lleva Nombre y Fecha. Ni marca ni datos de alumnos.
6. La hoja de respuestas es una página aparte, con los mismos datos, y nunca se imprime con las copias del grupo.

## Ejercicios del primer corte

| Tipo | Datos | Lo que hace el alumno | Límite |
|---|---|---|---|
| `contar` | filas de dibujo y cantidad | escribe cuántos hay | 2–5 filas, 1–10 |
| `comparar` | dos dibujos con cantidad distinta | encierra dónde hay más | 1–10 |
| `completar_a` | dibujo, cuántos hay, meta | dibuja los que faltan y escribe cuántos | meta hasta 10 |
| `silabas` | dibujo, sílabas, cuál falta | completa la palabra con el banco | 3–6 palabras |
| `relacionar` | pares dibujo–palabra | une con una línea | 3–5 pares, sin repetir |
| `escribir` | consigna, dibujos opcionales, renglones | escribe o dibuja | 1–4 renglones |
| `votos` | 3–4 opciones con dibujo y votos | cuenta, colorea un cuadrito por voto y contesta | 1–8 votos, una sola ganadora |
| `leer_fraccion` | partes y rayadas | escribe la fracción | denominador 2, 4 u 8 |
| `colorear_fraccion` | fracciones | colorea la parte que se pide | igual |
| `recta_fraccion` | fracciones entre 0 y 1 | las ubica en la recta | 2–4, en octavos exactos |
| `jarras` | cuartos de litro en cada jarra | escribe cuántos litros hay | 2–3 jarras de 2 litros |
| `problema` | texto, respuesta y unidad | dibuja cómo lo pensó y completa la respuesta | 1 recuadro |

`silabas` sólo usa el nombre de los dibujos del catálogo, con su división; otra división («lib-ro») se rechaza con `worksheet_syllables_mismatch`. Las preguntas de `votos` (cuál ganó, cuántos más, cuántos en total) las redacta el código.

## Catálogo de dibujos

![62 dibujos](mockups/0025/12-catalogo-dibujos.png)

Trazos propios en `worksheet_icons.py`, con nombre, género, plural y división silábica. Son 62, los de la lámina. Agregar uno es agregar una entrada con su división silábica.

## Encaje

- `AnnexContentData` gana un campo opcional `worksheet`. Un anexo guardado sin él se ve igual que hoy.
- Con `worksheet`, `render_annex_pdf` usa el dibujante nuevo (`pdf_worksheet.py`).
- Es contenido, no formato: respeta «A prueba de formatos» de la 0025.

## Cortes

1. Datos, validación, dibujante y hoja de respuestas (este corte; sin IA ni pantallas).
2. Más dibujos y división silábica en el catálogo; Luna llena las hojas (abajo). Se mide con temas de 1.º y 3.º.
3. Más tipos: recortar y clasificar, reloj, dinero, partes de un dibujo.

## Luna llena las hojas

- **Cuándo.** Al pedir ejercicios, una hoja de trabajo o un anexo, y al planear, sólo con grado de primaria reconocido. En lo demás, lo que se manda a la IA no cambia.
- **Qué devuelve.** `documento` gana `hojas`: de cero a tres, cada una con `titulo` y sus ejercicios. `contenido` puede ir vacío si sólo se pidió la hoja. Los dibujos salen de una lista cerrada. Si ningún tipo sirve para el tema, no hay hoja y el ejercicio va en `contenido`, como hoy.
- **Qué recibe la docente.** Hasta tres PDF en Documentos: el material, «Hojas: …» (una página por hoja, sin respuestas) y «Respuestas: …». El de respuestas nunca se mezcla con el que se reparte. No cuentan para el límite de documentos y el mensaje sigue costando un crédito.
- **Se guarda todo o nada.** Cada hoja se valida y se dibuja antes de guardar, en la misma transacción que el turno.
- **Si una hoja no cuadra o no cabe,** se le devuelve el motivo a la IA una sola vez. Si vuelve a fallar, se entrega lo demás y el mensaje dice que la hoja no salió; nunca se afirma que está lista. Los dos intentos suman en el costo del ámbito.
- **Correcciones.** «Hazla más fácil» recibe los datos de la hoja anterior y entrega una versión nueva completa.
- **Por grado.** En 1.º y 2.º las consignas que escribe la IA tienen diez palabras o menos; las fracciones empiezan en 3.º. Se valida, no sólo se pide.
- **Problemas escritos.** Es la única respuesta que da la IA; el mensaje invita a revisarla.

### Medición con el modelo real

Doce pedidos de 1.º y 3.º. Una hoja tarda unos 2 segundos y una planeación con su hoja, de 13 a 20. En las hojas revisadas las respuestas son correctas. De la medición salieron estas reglas:

- Luna no escribe la regla de lectura: salía larga y a veces falsa. La ponen `votos` y `jarras`.
- Las hojas seguidas que caben en una página se unen, salvo que la docente pida varias o que una planeación las cite por su título.
- Las hojas se deciden antes que el texto de la planeación, para que las sesiones citen hojas que existen.
- Los dibujos se le dan con sus sílabas, para que no las divida ella.

Ejemplos: [hojas hechas por Luna](mockups/0025/13-hojas-hechas-por-luna.png).
