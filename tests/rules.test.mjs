/**
 * Pruebas de reglas de Firestore (emulador local).
 * No usan secretos ni tocan la base real.
 *
 * Casos:
 *  1.  M17 campo sin rutina             → permitido
 *  2.  M17 campo CON rutina             → rechazado (campo extra no permitido)
 *  3.  M17 gym sin rutina               → permitido
 *  4.  PS campo sin rutina              → permitido
 *  5.  PS gym sin rutina                → rechazado
 *  6.  PS gym con rutina                → permitido
 *  7.  Registro con campo extra         → rechazado
 *  8.  Leer registros sin usuario       → rechazado
 */

import { readFileSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";
import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
} from "@firebase/rules-unit-testing";
import { serverTimestamp } from "firebase/firestore";

const __dir = dirname(fileURLToPath(import.meta.url));
const rules = readFileSync(resolve(__dir, "../firestore.rules"), "utf8");

const BASE = {
  semana: 1,
  sesionId: "abc123",
  orden: 1,
  nombre: "Juan",
  apellido: "García",
  email: "juan@ejemplo.com",
};

let testEnv;

before(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: "test-casi-rules",
    firestore: {
      rules,
      host: "localhost",
      port: 8080,
    },
  });
});

after(async () => {
  await testEnv.cleanup();
});

function reg(extra = {}) {
  // serverTimestamp() es lo que usa la web app; la regla verifica ts == request.time
  return { ...BASE, ts: serverTimestamp(), ...extra };
}

function col() {
  return testEnv.unauthenticatedContext().firestore().collection("registros");
}

it("1. M17 campo sin rutina → permitido", async () => {
  await assertSucceeds(col().add(reg({ categoria: "M17", tipo: "campo" })));
});

it("2. M17 campo CON rutina → rechazado", async () => {
  await assertFails(col().add(reg({ categoria: "M17", tipo: "campo", rutina: "r1" })));
});

it("3. M17 gym sin rutina → permitido", async () => {
  await assertSucceeds(col().add(reg({ categoria: "M17", tipo: "gym" })));
});

it("4. PS campo sin rutina → permitido", async () => {
  await assertSucceeds(col().add(reg({ categoria: "PS", tipo: "campo" })));
});

it("5. PS gym sin rutina → rechazado", async () => {
  await assertFails(col().add(reg({ categoria: "PS", tipo: "gym" })));
});

it("6. PS gym con rutina → permitido", async () => {
  await assertSucceeds(col().add(reg({ categoria: "PS", tipo: "gym", rutina: "rutina-a" })));
});

it("7. Registro con campo extra → rechazado", async () => {
  await assertFails(col().add(reg({ categoria: "M17", tipo: "campo", extra: "hack" })));
});

it("8. Leer registros sin usuario → rechazado", async () => {
  const q = testEnv.unauthenticatedContext().firestore().collection("registros");
  await assertFails(q.get());
});
