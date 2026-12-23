# 0025 · Material concreto, no genérico

Referencias aprobadas como base el 23 de diciembre de 2026: [mockups/0025](mockups/0025). Falta la opinión de una docente de 1.º y 3.º.

## Qué hace concreto a un material

1. **PDA oficiales.** Contenido y PDA salen literales del catálogo; el modelo los cita por `id` y nunca los redacta. Un `id` que no se le dio se rechaza.
2. **Un problema del grupo.** Parte de una situación con cantidades, no de «la importancia de…».
3. **Instrucciones que se pueden seguir.** Qué dice la docente, qué hace el alumnado y con qué material. En matemáticas, las cuentas vienen resueltas para ella.
4. **Qué observar.** Cada sesión deja una evidencia y dice una conducta visible.
5. **Anexos que se resuelven.** El dibujo da información necesaria. En 1.º: poco texto, letra grande y renglones. Se imprimen en blanco y negro.
6. **Rúbricas del proyecto.** Cada nivel describe algo de ese trabajo; no «excelente, bueno, regular».

Escuela, fechas, nombres, texto de los PDA, tablas y dibujos los pone el código; el modelo sólo escribe lo que cambia.

## Catálogo (primer corte)

`src/aulalista_api/data/pda_primaria.json`: 247 contenidos y 1,327 PDA de los Programas Sintéticos de las fases 3, 4 y 5 (SEP, 2025), extraídos por celda de sus tablas, con número y página de origen. Los PDF no se guardan en el repositorio. Donde el panorama y las tablas del programa no coinciden, manda la tabla. Un contenido puede existir en un solo grado de su fase.

El `id` es `f<fase>-<campo>-<contenido>-<grado>-<n>`; cambiar el orden del archivo cambia los `id`, así que una edición nueva de los programas necesita otro prefijo.

## Después

Planeación con este formato, anexos con dibujos, instrumentos por proyecto y herramientas didácticas. Cada corte se mide con temas de 1.º y 3.º.
