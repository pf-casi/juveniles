#!/usr/bin/env node
/**
 * scripts/restaurar.js
 * Restaura documentos de Firestore desde un backup de pf-casi/juveniles-backup.
 *
 * Modos:
 *   simular            Solo lee y reporta diferencias. No escribe nada.
 *   restaurar          Agrega los documentos que faltan. No pisa ni borra existentes.
 *   restaurar-modificados  Agrega faltantes Y sobreescribe los que cambiaron.
 *                     Solo se permite con categoria especifica (no "todas").
 *
 * Env:
 *   FIREBASE_SERVICE_ACCOUNT  JSON de la cuenta de servicio (secreto).
 *                             No requerido si FIRESTORE_EMULATOR_HOST esta seteado.
 *   FIRESTORE_EMULATOR_HOST   Si esta seteado, apunta al emulador local.
 *   INPUT_FECHA               Carpeta de backup (YYYY-MM-DD).
 *   INPUT_CATEGORIA           Categoria a restaurar, o "todas" (no permitido para restaurar-modificados).
 *   INPUT_COLECCIONES         Comma-separated: sesiones,registros,semanas,tablas
 *   INPUT_MODO                simular | restaurar | restaurar-modificados
 *   INPUT_CONFIRMAR           Debe ser exactamente "RESTAURAR" para escribir en la base real.
 *   BACKUP_DIR                Ruta base del repo backup (default: ../juveniles-backup).
 *
 * Logs: solo conteos. Nunca nombres, mails ni datos personales.
 */

import { readFileSync, existsSync } from "fs";
import { createRequire } from "module";
const require = createRequire(import.meta.url);
const admin   = require("firebase-admin");

// ── Inicializar Firebase ──────────────────────────────────
const usaEmulador = !!process.env.FIRESTORE_EMULATOR_HOST;
if (usaEmulador) {
  admin.initializeApp({ projectId: process.env.GCLOUD_PROJECT || "test-restaurar" });
  console.log("Emulador Firestore: " + process.env.FIRESTORE_EMULATOR_HOST);
} else {
  const sa = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
  admin.initializeApp({ credential: admin.credential.cert(sa) });
  console.log("Base de datos real (proyecto: " + sa.project_id + ")");
}
const db = admin.firestore();

// ── Parametros ────────────────────────────────────────────
const fecha      = (process.env.INPUT_FECHA        || "").trim();
const catInput   = (process.env.INPUT_CATEGORIA    || "todas").trim();
const colsInput  = (process.env.INPUT_COLECCIONES  || "sesiones,registros,semanas,tablas").trim();
const modo       = (process.env.INPUT_MODO         || "simular").trim();
const confirmar  = (process.env.INPUT_CONFIRMAR    || "").trim();
const backupBase = (process.env.BACKUP_DIR         || "../juveniles-backup").trim();

if (!fecha) { console.error("ERROR: INPUT_FECHA requerido (ej: 2026-12-16)"); process.exit(1); }

const MODOS_OK = ["simular", "restaurar", "restaurar-modificados"];
if (!MODOS_OK.includes(modo)) {
  console.error("ERROR: INPUT_MODO debe ser uno de: " + MODOS_OK.join(", "));
  process.exit(1);
}

const escribe   = modo !== "simular";
const modificados = modo === "restaurar-modificados";

if (modificados && catInput === "todas") {
  console.error("ERROR: restaurar-modificados requiere una categoria especifica (no 'todas').");
  process.exit(1);
}

// Verificar confirmacion cuando va contra la base real
if (escribe && !usaEmulador) {
  if (confirmar !== "RESTAURAR") {
    console.error("CANCELADO: para escribir en la base real, INPUT_CONFIRMAR debe ser exactamente RESTAURAR.");
    process.exit(1);
  }
}

const colsOk     = ["sesiones", "registros", "semanas", "tablas"];
const colecciones = colsInput.split(",").map(s => s.trim()).filter(c => colsOk.includes(c));
if (!colecciones.length) {
  console.error("ERROR: INPUT_COLECCIONES debe incluir al menos una de: " + colsOk.join(", "));
  process.exit(1);
}

const backupDir = `${backupBase}/${fecha}`;
if (!existsSync(backupDir)) {
  console.error("ERROR: carpeta de backup no encontrada: " + backupDir);
  process.exit(1);
}

console.log("-".repeat(50));
console.log("Fecha:      " + fecha);
console.log("Categoria:  " + catInput);
console.log("Colecciones:" + colecciones.join(", "));
console.log("Modo:       " + modo + (escribe && !usaEmulador ? " [BASE REAL]" : ""));
console.log("-".repeat(50));

// ── Helpers ───────────────────────────────────────────────

function leerBackup(nombre) {
  const path = `${backupDir}/${nombre}.json`;
  if (!existsSync(path)) { console.log("  " + nombre + ".json no encontrado, saltear."); return []; }
  return JSON.parse(readFileSync(path, "utf8"));
}

/** Convierte strings ISO y objetos {_seconds,_nanoseconds} a Timestamp (recursivo). */
function convertirFechas(obj) {
  if (obj === null || obj === undefined) return obj;
  if (typeof obj === "string") {
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(obj)) {
      const d = new Date(obj);
      if (!isNaN(d)) return admin.firestore.Timestamp.fromDate(d);
    }
    return obj;
  }
  if (typeof obj === "object" && !Array.isArray(obj)) {
    if ("_seconds" in obj && "_nanoseconds" in obj) {
      return new admin.firestore.Timestamp(obj._seconds, obj._nanoseconds);
    }
    const r = {};
    for (const k of Object.keys(obj)) r[k] = convertirFechas(obj[k]);
    return r;
  }
  if (Array.isArray(obj)) return obj.map(convertirFechas);
  return obj;
}

/** JSON.stringify con claves ordenadas para comparacion independiente del orden. */
function stableJson(obj) {
  if (obj === null || typeof obj !== "object") return JSON.stringify(obj);
  if (Array.isArray(obj)) return "[" + obj.map(stableJson).join(",") + "]";
  // Serializar Timestamp a string comparable
  if (obj._methodName === "serverTimestamp") return '"[serverTimestamp]"';
  if (obj.toMillis) return '"ts:' + obj.toMillis() + '"';
  const keys = Object.keys(obj).sort();
  return "{" + keys.map(k => JSON.stringify(k) + ":" + stableJson(obj[k])).join(",") + "}";
}

/** Compara el doc existente con los datos del backup (ignorando orden de campos). */
function cambiaron(actual, backup) {
  return stableJson(actual) !== stableJson(backup);
}

/** Filtra documentos por categoria segun la coleccion. */
function filtrarPorCat(docs, coleccion) {
  if (catInput === "todas") return docs;
  return docs.filter(d => {
    switch (coleccion) {
      case "sesiones":  return d.categoria === catInput;
      case "registros": return d.categoria === catInput;
      case "semanas":   return (d.id || "").startsWith(catInput + "_");
      case "tablas":    return d.id === catInput;
      default:          return true;
    }
  });
}

// ── Procesar una coleccion ────────────────────────────────
async function procesarColeccion(nombre) {
  console.log("\n[" + nombre + "]");
  const todos = leerBackup(nombre);
  const docs  = filtrarPorCat(todos, nombre);
  console.log("  Backup: " + docs.length + " documentos");
  if (!docs.length) return;

  const col = db.collection(nombre);

  // Leer todos los IDs existentes
  const existSnap = await col.select().get();
  const existIds  = new Set(existSnap.docs.map(d => d.id));

  let nuevos    = 0;
  let distintos = 0;
  let iguales   = 0;
  let escritos  = 0;

  const BATCH = 400;
  let batch = db.batch();
  let ops   = 0;

  async function flushBatch() {
    if (ops > 0) { await batch.commit(); batch = db.batch(); ops = 0; }
  }

  for (const doc of docs) {
    const { id, ...campos } = doc;
    if (!id) { console.log("  AVISO: documento sin id, saltear."); continue; }

    const datos = convertirFechas(campos);

    if (!existIds.has(id)) {
      nuevos++;
      if (escribe) {
        batch.set(col.doc(id), datos);
        ops++;
        if (ops >= BATCH) await flushBatch();
        escritos++;
      }
    } else {
      // Comparar (solo necesario en simular o restaurar-modificados)
      if (modo !== "restaurar") {
        const snap = await col.doc(id).get();
        if (cambiaron(snap.data(), datos)) {
          distintos++;
          if (modificados) {
            batch.set(col.doc(id), datos);
            ops++;
            if (ops >= BATCH) await flushBatch();
            escritos++;
          }
        } else {
          iguales++;
        }
      } else {
        iguales++; // en modo restaurar no comparamos, solo ignoramos existentes
      }
    }
  }

  await flushBatch();

  console.log("  Nuevos (faltan en Firestore):   " + nuevos);
  if (modo !== "restaurar") {
    console.log("  Cambiaron desde el backup:      " + distintos);
    console.log("  Sin cambios:                    " + iguales);
  }

  if (modo === "simular") {
    if (nuevos > 0)    console.log("  -> SIMULAR: se restaurarian " + nuevos + " documentos nuevos");
    if (distintos > 0) console.log("  -> SIMULAR: " + distintos + " documentos difieren (restaurar-modificados los volveria al backup)");
  } else {
    console.log("  Escritos:                       " + escritos);
  }
}

// ── Main ─────────────────────────────────────────────────
for (const col of colecciones) {
  await procesarColeccion(col);
}

console.log("\n" + "-".repeat(50));
if (modo === "simular") {
  console.log("Simulacion completa. Nada fue escrito.");
} else if (modo === "restaurar") {
  console.log("Restauracion completa. Solo se agregaron documentos faltantes; nada fue borrado ni pisado.");
} else {
  console.log("Restauracion completa. Se agregaron faltantes y se volvieron al backup los modificados.");
}
