# 0028 · Seis proyectos listos por grado

Pedido de producto, 23 de diciembre de 2026: la docente quiere elegir, no empezar de cero. Referencias aprobadas como base: [3.º](mockups/0025/6-proyectos-tercero.png) y [1.º](mockups/0025/7-proyectos-primero.png).

## Qué hace

1. En Inicio, un grupo de 1.º o 3.º de primaria muestra «Proyectos» junto a las sugerencias. Los demás grados no lo muestran hasta tener los suyos.
2. Se ven seis tarjetas: título, producto y campos. No es una sección nueva de la navegación; «atrás» vuelve a Inicio.
3. «Elegir» vuelve a Inicio con el mensaje para Luna ya escrito y el cursor al final. La docente lo cambia si quiere y lo envía. Nada se manda ni se cobra antes.
4. Luna entrega la planeación en PDF como siempre (spec 0025), con sus PDA, hojas y rúbrica.
5. «Crear uno con lo que vive mi grupo» deja escrito el principio de un mensaje para contarle a Luna qué pasa en el grupo.

Si ya había algo escrito en el mensaje, no se borra: se pregunta antes de cambiarlo.

## El mensaje

> Haz la planeación del proyecto «El puesto de aguas frescas» para mi grupo, en 5 sesiones de 50 minutos.
> Producto: …
> Contenidos: …; ….
> Situación: …

Sale completo de la tabla de abajo; no lleva nombres de estudiantes. Los contenidos van por su nombre oficial, no por clave; si es largo, sólo su principio. La situación va al final, donde queda el cursor, porque es lo que más conviene adaptar. Los PDA los sigue eligiendo Luna de la lista cerrada del grado.

## Catálogo

Los datos viven en `web/src/acenta/projects.ts`. Una prueba comprueba que cada contenido existe en `pda_primaria.json` con PDA para ese grado, y que el primer campo es el principal: de él sale la metodología. Entre los seis de un grado aparecen los cuatro campos.

L: Lenguajes · S: Saberes y Pensamiento Científico · E: Ética, Naturaleza y Sociedades · H: De lo Humano y lo Comunitario. El número es el del contenido en el programa.

### 3.º

| Proyecto | Producto | Contenidos | Situación |
|---|---|---|---|
| El puesto de aguas frescas | Puesto en el recreo y recetario | S16, S13, S3, L8 | El grupo quiere ofrecer agua de fruta en el recreo a otro grupo. Hay jarras de 2 litros y vasos de ¼ de litro. ¿Cuántas jarras hay que preparar para que alcance, y cómo la hacemos con poca azúcar? |
| El mapa de los que caminan a la escuela | Mapa con rutas seguras | E5, E1, L16, S19 | Varios estudiantes llegan caminando y cruzan calles distintas. ¿Por dónde conviene caminar y qué cruces hay que evitar? |
| Se arregla, no se tira | Taller de reparación con otro grupo | S6, S7, E4, L8 | En una semana se tiran en el salón lápices cortos, cuadernos a medias y mochilas con el cierre roto. ¿Qué se puede arreglar o volver a usar antes de tirarlo? |
| Lo que cuentan las abuelas | Libro de relatos del pasado | L1, L14, E11, H11 | Cada familia guarda historias de cómo era el lugar hace 40 o 50 años, y casi ninguna está escrita. ¿Qué cambió y qué sigue igual? |
| El jardín de los polinizadores | Macetas y bitácora de visitas | S4, S5, E2, L6 | En el patio se ven pocas abejas y mariposas. ¿Qué plantas las atraen y cuántas visitas reciben nuestras macetas en una semana? |
| Juegos de patio para todos | Feria con reglas adaptadas | H16, H15, H3, L8 | En el recreo siempre juegan los mismos y hay quien se queda fuera. ¿Qué cambiamos en las reglas, el espacio o el material para que jueguen todos? |

### 1.º

| Proyecto | Producto | Contenidos | Situación |
|---|---|---|---|
| Letreros para que nadie se pierda | Letreros puestos en la escuela | L10, L1, H1 | Quien llega por primera vez no sabe dónde están el baño, la dirección o la biblioteca. ¿Qué letreros faltan y cómo los hacemos para que se entiendan sin preguntar? |
| La tiendita de 1.º | Tienda con precios hasta 100 | S10, S9, L10, S2 | El grupo abre una tiendita de envases vacíos con precios enteros y monedas de papel de 1, 2, 5 y 10 pesos. ¿Cuánto pago y cuánto me regresan? |
| ¿Quién vive en nuestro patio? | Álbum de plantas y animales | S3, S16, E2, L5 | En el patio hay plantas, hormigas, pájaros y otros seres vivos que casi nadie mira. ¿Quiénes son, cuántos vemos y qué necesitan? |
| Mi nombre tiene historia | Libro de los nombres del grupo | L1, L3, E10, H4 | Cada nombre lo eligió alguien por una razón. ¿Quién escogió el mío, qué significa y cómo se escribe? |
| Reciclamos ritmos | Banda con instrumentos hechos a mano | L23, L22, S7, E3 | En casa se tiran botellas, latas y cajas. ¿Qué suena fuerte, qué suena suave y cómo tocamos juntos una canción? |
| Así me cuido, así te cuido | Acuerdos ilustrados del salón | H14, H20, E12, L7 | En el salón hay golpes al correr, manos sin lavar y días en que alguien está triste. ¿Qué acuerdos nos ayudan a cuidarnos y cómo los recordamos? |

Cinco sesiones de 50 minutos; la docente puede cambiarlo en el mensaje.

## Después, no en este corte

- Guardar qué proyecto se eligió y cuándo se terminó, en su propia tabla (#231, #234).
- Otros seis al mes según los contenidos que falten.
- Los demás grados.
