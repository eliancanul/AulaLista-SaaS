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

`silabas` sólo usa el nombre de los dibujos del catálogo. Las preguntas de `votos` (cuál ganó, cuántos más, cuántos en total) las redacta el código.

## Catálogo de dibujos

Trazos propios en `worksheet_icons.py`, con nombre, género y plural. Primer catálogo: manzana, naranja, plátano, pera, casa, luna, gato, mesa, barco, libro, sol, flor, árbol, pelota, pez, vaso, más los letreros de la imagen 4 (lavabo, basura, salida). Agregar uno es agregar una entrada.

## Encaje

- `AnnexContentData` gana un campo opcional `worksheet`. Un anexo guardado sin él se ve igual que hoy.
- Con `worksheet`, `render_annex_pdf` usa el dibujante nuevo (`pdf_worksheet.py`).
- Es contenido, no formato: respeta «A prueba de formatos» de la 0025.

## Cortes

1. Datos, validación, dibujante y hoja de respuestas (este corte; sin IA ni pantallas).
2. Luna los llena desde el chat y dentro de una planeación; se dibuja la hoja antes de guardarla (que quepa sólo se sabe ahí), se valida la consigna según el grado y la docente puede ver las respuestas. Se mide con temas de 1.º y 3.º.
3. Más tipos: recortar y clasificar, reloj, dinero, partes de un dibujo.
