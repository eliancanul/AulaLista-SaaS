import { expect, it } from "vitest";
import { buildTodayCards, greetingFor } from "../src/acenta/ChatHome";
import type { GroupState } from "../src/acenta/grupo";
import { buildGroupState } from "../src/acenta/grupo/demo";

it("saluda según la hora local", () => {
  expect(greetingFor(8)).toBe("Buenos días.");
  expect(greetingFor(12)).toBe("Buenas tardes.");
  expect(greetingFor(18)).toBe("Buenas tardes.");
  expect(greetingFor(19)).toBe("Buenas noches.");
});

it("deriva las tarjetas de «Lo que sigue» solo de datos del grupo", () => {
  const state = buildGroupState();
  const cards = buildTodayCards(state);
  expect(cards.map((c) => c.id)).toEqual(["attendance", "annexes", "delivery"]);
  const attendance = cards[0]!;
  // Hoy la lista sigue abierta: pendiente, con lo anotado hasta ahora.
  expect(attendance.badge).toEqual({ tone: "wait", label: "Pendiente" });
  expect(attendance.title).toBe("Pasar lista");
  expect(attendance.text).toContain("Aún no registras la asistencia de hoy.");
  expect(attendance.text).toContain("3 faltas y 1 retardo");
  const annexes = cards[1]!;
  expect(annexes.badge.label).toBe("2 anexos");
  expect(annexes.action).toEqual({ label: "Registrar anexos", target: "bitacora" });
  const delivery = cards[2]!;
  expect(delivery.title).toBe("Entrega de noviembre");
  expect(delivery.text).toBe("5 de 5 apartados listos");
  expect(delivery.action.target).toBe("entrega");
});

it("con la lista de hoy cerrada la tarjeta queda «Registrada» con los conteos", () => {
  const base = buildGroupState();
  const card = buildTodayCards({ ...base, attendanceTaken: [...base.attendanceTaken, base.today] })[0]!;
  expect(card.badge).toEqual({ tone: "ok", label: "Registrada" });
  expect(card.title).toBe("Lista");
  expect(card.text).toContain("3 faltas y 1 retardo");
  expect(card.text).toContain("El resto asistió");
});

it("una fila explícita de «Asistió» no cuenta como falta en la tarjeta", () => {
  const base = buildGroupState();
  const state: GroupState = {
    ...base,
    attendance: [...base.attendance, { studentId: "s01", date: base.today, status: "present", present: true }],
  };
  expect(buildTodayCards(state)[0]!.text).toContain("3 faltas y 1 retardo");
});

it("sin faltas hoy marca la lista como pendiente y sin anexos omite su tarjeta", () => {
  const base = buildGroupState();
  const state: GroupState = {
    ...base,
    attendance: base.attendance.filter((r) => r.date !== base.today),
    annexes: base.annexes.filter((a) => a.date !== base.today),
  };
  const cards = buildTodayCards(state);
  expect(cards.map((c) => c.id)).toEqual(["attendance", "delivery"]);
  expect(cards[0]!.badge).toEqual({ tone: "wait", label: "Pendiente" });
  expect(cards[0]!.text).toBe("Aún no registras la asistencia de hoy.");
});

it("en día sin clases no ofrece lista ni anexos", () => {
  const base = buildGroupState();
  const state: GroupState = { ...base, today: "2026-12-05" }; // sábado
  expect(buildTodayCards(state).map((c) => c.id)).toEqual(["delivery"]);
});

it("un grupo sin alumnos sólo pide agregarlos: no hay lista que pasar ni entrega que revisar", () => {
  const cards = buildTodayCards({ ...buildGroupState(), students: [] });
  expect(cards.map((c) => c.id)).toEqual(["students"]);
  expect(cards[0]!.action).toEqual({ label: "Agregar alumnos", target: "alumnos" });
});
