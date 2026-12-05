// Entrada del prototipo «Mi grupo». Solo de pruebas: el build de producción usa únicamente
// index.html, así que ni este harness ni src/acenta/grupo entran al bundle.
// Sin red: las llamadas HTTP de Acenta responden 503 y los datos del grupo viven en memoria.
import { createRoot } from "react-dom/client";
import { AcentaApp } from "../src/acenta/App";
import { AcentaApi } from "../src/acenta/api";
import { AcentaController } from "../src/acenta/controller";
import { createGroupPrototype } from "../src/acenta/grupo";
import { MemoryGroupRepository } from "../src/acenta/grupo/store";
import { session } from "./acenta-fixtures";
import { buildGroupState } from "./mi-grupo-fixtures";
import "../src/acenta/tokens.css";
import "../src/acenta/style.css";

window.fetch = async () => new Response(JSON.stringify({ detail: "Prototipo sin red" }), {
  status: 503, headers: { "content-type": "application/json" },
});
const controller = new AcentaController(new AcentaApi(session), null, crypto.randomUUID(), null);
const grupo = createGroupPrototype(new MemoryGroupRepository(buildGroupState()));
// El grupo cuelga de una escuela de su lista: la activamos para que el sidebar coincida.
controller.schools.addSchool({ shortName: "Primaria Ejemplo", grade: "4.º A" });
controller.navigate("grupo-bitacora");
createRoot(document.getElementById("root")!).render(<AcentaApp controller={controller} grupo={grupo} />);
