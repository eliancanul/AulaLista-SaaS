import { expect, it } from "vitest";
import { ApiError } from "../src/acenta/api";
import { sendOnce, startingCopies, tomorrowAt } from "../src/acenta/PrintDocument";
import type { PrintInput, PrintJob } from "../src/acenta/print-api";

it("las respuestas empiezan en una copia; las hojas, en las del grupo", () => {
  expect(startingCopies("Respuestas - Sumas.pdf", 28)).toBe(1);
  expect(startingCopies("Sumas.pdf", 28)).toBe(28);
  expect(startingCopies("Sumas.pdf", 80)).toBe(50);
});

it("mañana cruza el fin de año y conserva la hora guardada", () => {
  expect(tomorrowAt("06:30", new Date(2026, 11, 31, 23, 50))).toBe("2027-01-01T06:30");
});

/** Servidor mínimo: una clave repetida devuelve el mismo trabajo. */
function printer() {
  const jobs = new Map<string, PrintJob>();
  const plan: (Error | "lost" | Promise<void>)[] = [];
  const printDocument = async (_id: string, input: PrintInput) => {
    const step = plan.shift();
    if (step instanceof Error) throw step;
    const key = input.idempotency_key!;
    if (!jobs.has(key)) jobs.set(key, { status: "sent", copies: input.copies } as PrintJob);
    if (step === "lost") throw new ApiError(0, "unconfirmed");
    await step;
    return jobs.get(key)!;
  };
  return { jobs, plan, client: { printDocument } };
}
const now = (copies: number) => ({ mode: "now" as const, copies });

it("una respuesta perdida no imprime dos veces, aunque en medio haya un rechazo", async () => {
  const { jobs, plan, client } = printer();
  plan.push("lost", new ApiError(429, "rate_limited"), new ApiError(401, "session_required"));
  for (let i = 0; i < 3; i++) await expect(sendOnce(client, "doc-a", now(28))).rejects.toThrow();
  expect((await sendOnce(client, "doc-a", now(28))).repeated).toBe(true);
  expect(jobs.size).toBe(1);
  // Ya confirmado, pedirlo otra vez sí es otro envío.
  expect((await sendOnce(client, "doc-a", now(28))).repeated).toBe(false);
  expect(jobs.size).toBe(2);
});

it("terminar un envío no borra la duda de otro del mismo documento", async () => {
  const { jobs, plan, client } = printer();
  let finish = () => {};
  plan.push(new Promise<void>((done) => (finish = done)), "lost");
  const first = sendOnce(client, "doc-b", now(28));
  await expect(sendOnce(client, "doc-b", now(5))).rejects.toThrow();
  finish();
  await first;
  await sendOnce(client, "doc-b", now(5));
  expect(jobs.size).toBe(2);
});

it("dos envíos iguales a la vez: confirmar uno no olvida la duda del otro", async () => {
  const { jobs, plan, client } = printer();
  let finish = () => {};
  plan.push(new Promise<void>((done) => (finish = done)));
  const first = sendOnce(client, "doc-c", now(28));
  let lose = (_: Error) => {};
  plan.push(new Promise<void>((_, fail) => (lose = fail)));
  const second = sendOnce(client, "doc-c", now(28));
  finish();
  await first;
  lose(new ApiError(0, "unconfirmed"));
  await expect(second).rejects.toThrow();
  await sendOnce(client, "doc-c", now(28));
  expect(jobs.size).toBe(1);
});

it("si se canceló en Impresora, pedirlo de nuevo crea otro envío", async () => {
  const { jobs, plan, client } = printer();
  plan.push("lost");
  await expect(sendOnce(client, "doc-d", now(28))).rejects.toThrow();
  for (const job of jobs.values()) job.status = "cancelled";
  expect((await sendOnce(client, "doc-d", now(28))).job.status).toBe("sent");
  expect(jobs.size).toBe(2);
});

it("el envío nuevo tras cancelar también se repite sin duplicar si se pierde su respuesta", async () => {
  const { jobs, plan, client } = printer();
  plan.push("lost");
  await expect(sendOnce(client, "doc-e", now(28))).rejects.toThrow();
  for (const job of jobs.values()) job.status = "cancelled";
  plan.push(Promise.resolve(), "lost");
  await expect(sendOnce(client, "doc-e", now(28))).rejects.toThrow();
  await sendOnce(client, "doc-e", now(28));
  expect([...jobs.values()].filter((job) => job.status === "sent")).toHaveLength(1);
});
