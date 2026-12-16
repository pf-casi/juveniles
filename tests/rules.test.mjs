/**
 * Pruebas de reglas de Firestore (emulador local).
 * No usan secretos ni tocan la base real.
 *
 * Casos:
 *  1.  M17 campo sin rutina             → permitido
 *  2.  M17 campo CON rutina             → rechazado (campo extra no permitido)
 *  3.  M17 gym sin rutina               → permitido
 *  4.  PS campo sin rutina              → permitido
 *  5.  PS gym sin rutina                → permitido
 *  6.  PS gym con rutina                → rechazado (campo extra no permitido)
 *  7.  Registro con campo extra         → rechazado
 *  8.  Leer registros sin usuario       → rechazado
 *  9.  Admin puede borrar un registro   → permitido
 * 10.  PF no puede borrar un registro   → rechazado
 * 11.  Sin usuario no puede borrar      → rechazado
 */

import { readFileSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";
import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
} from "@firebase/rules-unit-testing";
import { serverTimestamp, setDoc, doc, deleteDoc } from "firebase/firestore";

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

it("5. PS gym sin rutina → permitido", async () => {
  await assertSucceeds(col().add(reg({ categoria: "PS", tipo: "gym" })));
});

it("6. PS gym con rutina → rechazado", async () => {
  await assertFails(col().add(reg({ categoria: "PS", tipo: "gym", rutina: "rutina-a" })));
});

it("7. Registro con campo extra → rechazado", async () => {
  await assertFails(col().add(reg({ categoria: "M17", tipo: "campo", extra: "hack" })));
});

it("8. Leer registros sin usuario → rechazado", async () => {
  const q = testEnv.unauthenticatedContext().firestore().collection("registros");
  await assertFails(q.get());
});

// ── Borrar registros ──────────────────────────────────────────
// Precarga un registro en el emulador (sin reglas) para poder intentar borrarlo.
const REG_ID_DEL = "reg-para-borrar";

before(async () => {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(
      doc(ctx.firestore(), "registros", REG_ID_DEL),
      { ...BASE, categoria: "M17", tipo: "campo", ts: new Date() }
    );
    // usuarios: admin y PF
    await setDoc(doc(ctx.firestore(), "usuarios", "admin-uid"),
      { activo: true, rol: "admin", categorias: { M17: true } });
    await setDoc(doc(ctx.firestore(), "usuarios", "pf-uid"),
      { activo: true, rol: "profe", categorias: { M17: true } });
  });
});

it("9. Admin puede borrar un registro → permitido", async () => {
  const ctx = testEnv.authenticatedContext("admin-uid");
  await assertSucceeds(deleteDoc(doc(ctx.firestore(), "registros", REG_ID_DEL)));
});

it("10. PF no puede borrar un registro → rechazado", async () => {
  // Reinserta el doc para que exista
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), "registros", REG_ID_DEL),
      { ...BASE, categoria: "M17", tipo: "campo", ts: new Date() });
  });
  const ctx = testEnv.authenticatedContext("pf-uid");
  await assertFails(deleteDoc(doc(ctx.firestore(), "registros", REG_ID_DEL)));
});

it("11. Sin usuario no puede borrar → rechazado", async () => {
  const ctx = testEnv.unauthenticatedContext();
  await assertFails(deleteDoc(doc(ctx.firestore(), "registros", REG_ID_DEL)));
});
