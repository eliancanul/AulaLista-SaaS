import { expect, it } from "vitest";
import { LUNA_REQUESTS, TOOL_REQUESTS, isUntouchedRequest } from "../src/acenta/luna-requests";
import { matchesLunaRule } from "../src/acenta/luna/lunaEngine";

const messages = [...LUNA_REQUESTS.map(({ message }) => message), ...Object.values(TOOL_REQUESTS)];

it.each(messages)("«%s» llega a Luna: ninguna regla local la toma como orden del grupo", (message) => {
  expect(isUntouchedRequest(message)).toBe(true);
  expect(matchesLunaRule(message.replace("[tema]", "una exposición oral"))).toBe(false);
});

it.each(["Califica la rúbrica del mural", "Lista de cotejo: todo en sí, menos Diego", "Hazme una lista de cotejo: todo en sí", "Abre la rúbrica del cuento"])(
  "«%s» sigue siendo una orden de calificar",
  (order) => expect(matchesLunaRule(order)).toBe(true),
);

it.each(["Hazme una rúbrica para calificar una exposición oral", "Elabora una lista de cotejo del cuento"])(
  "«%s» pide un material nuevo",
  (message) => expect(matchesLunaRule(message)).toBe(false),
);
