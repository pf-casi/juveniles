#!/usr/bin/env node
/**
 * scripts/restaurar.js
 * Restaura documentos de Firestore desde un backup de pf-casi/juveniles-backup.
 *
 * Env:
 *   FIREBASE_SERVICE_ACCOUNT  JSON de la cuenta de servicio (secreto)
 *                             No requerido si FIRESTORE_EMULATOR_HOST está seteado.
 *   FIRESTORE_EMULATOR_HOST   Si está seteado, apunta al emulador local.
 *   INPUT_FECHA               Carpeta de backup (YYYY-MM-DD)
 *   INPUT_CATEGORIA           Categoría a restaurar, o "todas"
 *   INPUT_COLECCIONES         Comma-separated: sesiones,registros,semanas,tablas
 *   INPUT_MODO                "simular" (default) o "restaurar"
 *   BACKUP_DIR                Ruta base del repo backup (default: ../juveniles-backup)
 *
 * Logs: solo conteos, nunca nombres, mails ni datos personales.
 */

import { readFileSync, existsSync } from "fs";
import { createRequire } from "module";
const require = createRequire(import.meta.url);
const admin   = require("firebase-admin");

// ── Inicializar Firebase ──────────────────────────────────
const usaEmulador = !!process.env.FIRESTORE_EMULATOR_HOST;
if (usaEmulador) {
  admin.initializeApp({ projectId: process.env.GCLOUD_PROJECT || "test-restaurar" });
  console.log(`Emulador Firestore: ${process.env.FIRESTORE_EMULATOR_HOST}`);
} else {
  const sa = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
  admin.initializeApp({ credential: admin.credential.cert(sa) });
  console.log("Base de datos real");
}
const db = admin.firestore();

// ── Parámetros ────────────────────────────────────────────
const fecha      = (process.env.INPUT_FECHA      || "").trim();
const catInput   = (process.env.INPUT_CATEGORIA  || "todas").trim();
const colsInput  = (process.env.INPUT_COLECCIONES|| "sesiones,registros,semanas,tablas").trim();
const modo       = (process.env.INPUT_MODO       || "simular").trim();
const backupBase = (process.env.BACKUP_DIR       || "../juveniles-backup").trim();

if (!fecha) { console.error("ERROR: INPUT_FECHA requerido (ej: 2026-12-16)"); process.exit(1); }

const simular    = modo !== "restaurar";
const colsOk     = ["sesiones","registros","semanas","tablas"];
const colecciones = colsInput.split(",").map(s=>s.trim()).filter(c=>colsOk.includes(c));

if (!colecciones.length) {
  console.error("ERROR: INPUT_COLECCIONES debe incluir al menos una de: "+colsOk.join(", "));
  process.exit(1);
}

const backupDir = `${backupBase}/${fecha}`;
if (!existsSync(backupDir)) {
  console.error(`ERROR: carpeta de backup no encontrada: ${backupDir}`);
  process.exit(1);
}

console.log("─".repeat(50));
console.log(`Fecha:      ${fecha}`);
console.log(`Categoría:  ${catInput}`);
console.log(`Colecciones:${colecciones.join(", ")}`);
console.log(`Modo:       ${simular ? "SIMULAR (sin escritura)" : "RESTAURAR"}`);
console.log("─".repeat(50));

// ── Helpers ───────────────────────────────────────────────

function leerBackup(nombre) {
  const path = `${backupDir}/${nombre}.json`;
  if (!existsSync(path)) { console.log(`  ${nombre}.json no encontrado, saltear.`); return []; }
  return JSON.parse(readFileSync(path, "utf8"));
}

/** Convierte strings ISO a Timestamp de Firestore (recursivo). */
function convertirFechas(obj) {
  if (obj === null || obj === undefined) return obj;
  if (typeof obj === "string") {
    // ISO 8601 con T y Z o +offset
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(obj)) {
      const d = new Date(obj);
      if (!isNaN(d)) return admin.firestore.Timestamp.fromDate(d);
    }
    return obj;
  }
  if (typeof obj === "object" && !Array.isArray(obj)) {
    // Objeto serializado de Timestamp: { _seconds, _nanoseconds }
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

/** Filtra documentos por categoría según la colección. */
function filtrarPorCat(docs, coleccion) {
  if (catInput === "todas") return docs;
  return docs.filter(d => {
    switch (coleccion) {
      case "sesiones":  return d.categoria === catInput;
      case "registros": return d.categoria === catInput;
      case "semanas":   return (d.id||"").startsWith(catInput+"_");
      case "tablas":    return d.id === catInput;
      default:          return true;
    }
  });
}

// ── Restaurar una colección ────────────────────────────────
async function procesarColeccion(nombre) {
  console.log(`\n[${nombre}]`);
  const todos  = leerBackup(nombre);
  const docs   = filtrarPorCat(todos, nombre);
  console.log(`  Backup: ${docs.length} documentos`);
  if (!docs.length) return;

  // Cargar IDs existentes en Firestore
  const col = db.collection(nombre);
  const existSnap = await col.select().get();
  const existIds = new Set(existSnap.docs.map(d => d.id));

  let nuevos   = 0;
  let cambiaron = 0;
  let iguales  = 0;

  const batch_size = 400;
  let batch = db.batch();
  let ops   = 0;

  for (const doc of docs) {
    const { id, ...campos } = doc;
    if (!id) { console.log("  AVISO: documento sin id, saltear."); continue; }

    const datos = convertirFechas(campos);

    if (!existIds.has(id)) {
      // Documento nuevo (falta en Firestore)
      nuevos++;
      if (!simular) {
        batch.set(col.doc(id), datos);
        ops++;
        if (ops >= batch_size) { await batch.commit(); batch = db.batch(); ops = 0; }
      }
    } else {
      // Documento existente: comparar para el log (sin mostrar contenido personal)
      const snapDoc = await col.doc(id).get();
      const actual  = JSON.stringify(snapDoc.data());
      const nuevo_  = JSON.stringify(datos);
      if (actual !== nuevo_) {
        cambiaron++;
        // En modo restaurar: NO sobreescribir. Restaurar solo lo que falta.
        // Si querés pisar datos, se haría manualmente.
      } else {
        iguales++;
      }
    }
  }

  if (ops > 0 && !simular) await batch.commit();

  console.log(`  Nuevos (faltan en Firestore):   ${nuevos}`);
  console.log(`  Cambiaron desde el backup:      ${cambiaron}`);
  console.log(`  Sin cambios:                    ${iguales}`);
  if (simular && nuevos > 0)    console.log(`  -> SIMULAR: se restaurarian ${nuevos} documentos nuevos`);
  if (simular && cambiaron > 0) console.log(`  -> SIMULAR: ${cambiaron} documentos difieren (no se pisarian, restaurar solo agrega)`);
  if (!simular && nuevos > 0)   console.log(`  -> RESTAURAR: ${nuevos} documentos escritos`);
}

// ── Main ──────────────────────────────────────────────────
for (const col of colecciones) {
  await procesarColeccion(col);
}

console.log("\n" + "─".repeat(50));
console.log(simular
  ? "Simulacion completa. Nada fue escrito."
  : "Restauracion completa. Solo se agregaron documentos faltantes; nada fue borrado.");
