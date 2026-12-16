/**
 * Pruebas de reglas de Firestore (emulador)
 * Corren en GitHub Actions sin tocar la base real.
 *
 * Casos cubiertos:
 *  1. Registro M17 campo sin "rutina" → permitido
 *  2. Registro PS campo sin "rutina" → permitido
 *  3. Registro PS gym sin "rutina" → rechazado
 *  4. Registro PS gym con "rutina" → permitido
 */

import { readFileSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";
import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
} from "@firebase/rules-unit-testing";

const __dir = dirname(fileURLToPath(import.meta.url));
const rules = readFileSync(resolve(__dir, "../firestore.rules"), "utf8");

const NOW = new Date();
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
  return { ...BASE, ts: testEnv.firestore().FieldValue?.serverTimestamp?.() ?? NOW, ...extra };
}

// Helper: escribe sin auth (como hace el jugador en la app)
function col() {
  return testEnv.unauthenticatedContext().firestore().collection("registros");
}

it("1. M17 campo sin rutina → permitido", async () => {
  await assertSucceeds(
    col().add(reg({ categoria: "M17", tipo: "campo" }))
  );
});

it("2. PS campo sin rutina → permitido", async () => {
  await assertSucceeds(
    col().add(reg({ categoria: "PS", tipo: "campo" }))
  );
});

it("3. PS gym sin rutina → rechazado", async () => {
  await assertFails(
    col().add(reg({ categoria: "PS", tipo: "gym" }))
  );
});

it("4. PS gym con rutina → permitido", async () => {
  await assertSucceeds(
    col().add(reg({ categoria: "PS", tipo: "gym", rutina: "rutina-a" }))
  );
});
