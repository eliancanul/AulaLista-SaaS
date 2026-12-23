# 0017 · Rediseño «Barro» de Acenta

Estado: dirección visual aprobada por el propietario el 2026-12-06. Issues: #149 tokens y modo oscuro, #150 menú y barra, #157 pantallas existentes; las pantallas nuevas y los componentes de chat siguen 0016. Falta implementarla.
Mockups: [pantallas en oscuro](mockups/rediseno-acenta/barro/oscuro/) (19), [componentes en el chat](mockups/rediseno-acenta/barro/chat/) (14) y [escenarios de importar planeación](mockups/rediseno-acenta/barro/importar/) (8). Las fuentes son [`mockups.html`](mockups/rediseno-acenta/barro/mockups.html), [`chat.html`](mockups/rediseno-acenta/barro/chat.html), [`importar.html`](mockups/rediseno-acenta/barro/importar.html) y [`barro.css`](mockups/rediseno-acenta/barro/barro.css), y todos los datos son ficticios.
Comportamiento del chat: [0016](0016-mi-grupo-chat-luna.md).

## Decisiones

1. **Dirección «Barro».** Se descartó la alternativa «Tinta».
   - Barro conserva la esencia de Acenta: barro mate para actuar, papel cálido, Instrument Serif en títulos y la marca actual.
   - Barro la actualiza con materiales, radios concéntricos y movimiento físico.
2. **El modo oscuro es la base y el claro es la alternativa.**
   - La primera visita abre en oscuro.
   - «Apariencia», en el menú de cuenta, cambia a claro o a «según el sistema».
   - La preferencia no contiene datos del grupo y puede guardarse en el navegador.
3. **Menú lateral de lista corta.** Sustituido por la [spec 0020](0020-inicio-y-escuela.md): barra superior con Inicio y Escuela. Decisión original: se descartaron el riel de iconos y el menú anterior; los dos siguen visibles con `?menu=riel` y `?menu=original`.
   - Lleva seis entradas sin títulos de sección: Luna, Bitácora, Alumnos, Evaluar, Entrega del mes y Documentos.
   - El cambio de grupo es una cápsula arriba. La cuenta va abajo.
   - Planeación vive dentro de Documentos.
   - No hay lista de conversaciones ni «Nueva conversación»: el chat es único y continuo, como pide [0014](0014-private-chat.md). La barra del chat muestra «Luna» y la fecha.
   - La barra superior muestra solo el título de la pantalla, sin la ruta.
4. **Menú de cuenta.** Se abre desde el nombre de la docente y contiene:
   - Escuelas y grupos;
   - Ciclo escolar;
   - Impresora;
   - Cuenta y plan;
   - Apariencia;
   - Soporte;
   - Cerrar sesión.

Esta spec cambia la composición de la barra descrita en [0015](0015-workspace-navigation.md): Soporte y la impresora pasan al menú de cuenta. Se mantienen sus garantías:

- el chat y el compositor quedan montados al cambiar de panel;
- nada privado va a URL, history ni almacenamiento;
- ningún panel se abre solo.

## Alcance de la refactorización

Decisión del propietario, 2026-12-06: el rediseño es una refactorización grande y no tiene que conservar cada detalle antiguo. Puede eliminar pantallas, componentes, rutas, estilos y pruebas que ninguna spec vigente respalde.

Se conservan:
1. el comportamiento que describen 0016, esta spec y las specs anteriores, salvo en lo que estas dos reemplazan;
2. las fronteras de [AGENTS.md](../../AGENTS.md): ámbito privado con propietario, sesión que falla cerrada, ninguna pérdida de datos y accesibilidad.

Si una prueba que falla protege una de esas garantías, se corrige el código y la prueba se mantiene. Si solo fija un detalle antiguo sin respaldo en una spec, se borra junto con su código. Cada PR lista lo que elimina y la spec que lo justifica.

## Lenguaje visual

### Color

Valores exactos en [`barro.css`](mockups/rediseno-acenta/barro/barro.css):

| Token | Oscuro | Claro | Uso |
|---|---|---|---|
| `--canvas` | `#141312` | `#f6f4ef` | Fondo |
| `--surface` | `#1f1d1b` | `#fffefc` | Tarjetas y lo que se lee |
| `--ink` / `--ink-3` | `#f3efe8` / `#a39c91` | `#1c1b19` / `#6f6a61` | Texto principal / secundario |
| `--clay` | `#d4806a` | `#964e3b` | Acción principal y selección |
| `--sage` | `#6fae8e` | `#3d6b59` | Asistió, cumplió, guardado |
| `--danger` | `#e46c5d` | `#a8281c` | Faltó, no lo hizo, errores |
| `--ochre` | `#e0a944` | `#c48a1e` | Señales y pendientes |
| `--on-solid` | `#1a1210` | `#fff` | Texto sobre rellenos de color |

En oscuro, los colores se aclaran para mantener el contraste, y el texto sobre barro, salvia o rojo usa `--on-solid`.

### Tipografía y forma

- **Familias.**
  - Instrument Serif para títulos.
  - Inter variable para lo demás, con `font-optical-sizing: auto`.
  - Ambas tienen licencia OFL, incluida junto a los mockups.
- **Tracking según el tamaño.** −1.2 % en títulos y +0.1 % en texto chico.
- **Cifras tabulares solo en datos.** Tablas, contadores y porcentajes; no en el cuerpo del texto.
- **Radios concéntricos.** Tarjetas de 22–24 px; controles en cápsula.

### Materiales

- **Sólido** para lo que se lee: listas, rúbricas y documentos.
- **Cristal** solo para lo que flota: menú lateral, barras, compositor, menús y hojas. Usa `backdrop-filter: blur(28px) saturate(170%)`.
- En la parte superior, el contenido se difumina al pasar bajo la barra. No hay líneas divisorias.
- Con transparencia reducida, el cristal pasa a superficie sólida.
- Con más contraste, los bordes se vuelven definidos.

### Movimiento

| Interacción | Movimiento |
|---|---|
| Presionar | Escala 0.97 en 100 ms |
| Aparece una tarjeta de Luna | Pasa de desenfoque y escala a nítida con un resorte de 0.35 s |
| La tarjeta se abre como vista | Resorte de 0.4 s sin rebote |
| Hoja móvil | Sigue al dedo 1:1 y conserva la velocidad al soltar (amortiguación 0.8, 0.3 s) |
| Menús | Resorte de 0.25 s desde su origen, nunca desde escala 0 |
| Acciones con teclado (pasar lista) | Sin animación |

Las animaciones se pueden interrumpir. Los menús y hojas modales oscurecen el fondo; la vista completa al lado del chat no lo hace. Con movimiento reducido, todo se resuelve con fundidos.

## Pantallas

Todas en [oscuro/](mockups/rediseno-acenta/barro/oscuro/):

- 00 · sistema visual
- 01 · inicio con Luna
- 02 · conversación con herramienta
- 03–04 · Bitácora
- 05 · Evaluar con rúbrica
- 06 · Entrega del mes
- 07 · Documentos
- 08 · Planeación
- 09 · impresora
- 10 · acceso
- 11 · celular
- 12 · modo claro
- 13 · Alumnos
- 14 · ficha de grupo
- 15 · importar planeación (los demás escenarios en [importar/](mockups/rediseno-acenta/barro/importar/))
- 16 · informe de rezago
- 17 · ciclo escolar
- 19 · menú de cuenta

## Orden de implementación

1. Tokens, fuentes y modo oscuro en `web/src/acenta/tokens.css`, sin cambiar el comportamiento.
2. Estructura: menú de lista corta, menú de cuenta y barra con título.
3. Componentes de chat de [0016](0016-mi-grupo-chat-luna.md).
4. Pantallas restantes, una por PR.

## Fuera de alcance

- Búsqueda con atajo ⌘K. Se omite por ahora (decisión del propietario, 2026-12-06).
- Cambios de backend.
- Precios o cobro.
- Documentos reales.
- IA.
- Nuevas herramientas fuera de 0016.

Los textos de las pantallas son propuestas; los contratos de cada función siguen en su propia spec.

## Verificación

- **Contraste.** Prueba automatizada de WCAG AA (4.5:1 en texto, 3:1 en controles) para cada par de tokens de texto y fondo, en oscuro y en claro.
- **Preferencias del sistema.** Pruebas de navegador con `prefers-reduced-motion`, `prefers-reduced-transparency` y `prefers-contrast`.
- **Navegación.** Prueba de navegador:
  - el menú muestra las seis entradas;
  - Impresora y Soporte se abren desde el menú de cuenta;
  - el chat sigue montado al cambiar de panel.
- **Comprobación humana.** Comparación visual contra los mockups en 1440 px y 390 px.
