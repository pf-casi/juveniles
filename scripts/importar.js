#!/usr/bin/env node
/**
 * scripts/importar.js
 * Carga import/<CAT>.json a Firestore como sesiones publicadas.
 * Se corre solo desde la Action importar.yml (nunca en la compu del admin).
 *
 * Env:
 *   FIREBASE_SERVICE_ACCOUNT  JSON de la cuenta de servicio (secreto del repo)
 *   INPUT_CATEGORIA           "M14" | "M16" | "M17" | "M19" | "todas"
 *   INPUT_TIPO                "campo" | "gym" | "ambos"
 */

import { readFileSync } from "fs";
import { createRequire } from "module";
const require = createRequire(import.meta.url);

// Firebase Admin
const admin = require("firebase-admin");

// ── Inicializar ───────────────────────────────────────────
const svcJson = process.env.FIREBASE_SERVICE_ACCOUNT;
if (!svcJson) { console.error("Falta FIREBASE_SERVICE_ACCOUNT"); process.exit(1); }
const svc = JSON.parse(svcJson);
admin.initializeApp({ credential: admin.credential.cert(svc) });
const db = admin.firestore();
db.settings({ ignoreUndefinedProperties: true });

// ── Parámetros ────────────────────────────────────────────
const catInput  = (process.env.INPUT_CATEGORIA || "todas").trim();
const tipoInput = (process.env.INPUT_TIPO      || "ambos").trim();

const TODAS_CATS = ["M12","M13","M14","M15","M16","M17","M19"];
const cats = catInput === "todas" ? TODAS_CATS : catInput.split(",").map(s => s.trim());
const tipos = tipoInput === "ambos" ? ["campo","gym"] : [tipoInput === "gym" ? "gym" : tipoInput];

console.log(`Importando categorías: ${cats.join(", ")} | tipos: ${tipos.join(", ")}`);

// ── Config de temporada ───────────────────────────────────
const TEMPORADA = {
  nombre: "Postemporada 2027",
  categorias: TODAS_CATS,
  inicio: "2026-12-14",
  fin: "2027-01-31",          // semana 7 para la mayoría
  finPorCategoria: {
    "M12": "2027-02-14",      // semana 9
    "M13": "2027-02-14"
  }
};

async function crearTemporadaSiNoExiste() {
  const ref = db.doc("config/temporada");
  const snap = await ref.get();
  if (!snap.exists) {
    await ref.set(TEMPORADA);
    console.log("config/temporada creado.");
  } else {
    // Siempre actualizar fin y finPorCategoria para reflejar cambios en el código
    await ref.update({
      fin: TEMPORADA.fin,
      finPorCategoria: TEMPORADA.finPorCategoria
    });
    console.log("config/temporada actualizado (fin + finPorCategoria).");
  }
}

// ── Importar una categoría/tipo ───────────────────────────
async function importarCatTipo(cat, tipo) {
  const path = `import/${cat}.json`;
  let data;
  try {
    data = JSON.parse(readFileSync(path, "utf8"));
  } catch (e) {
    console.log(`  ${cat}/${tipo}: archivo ${path} no encontrado, omitiendo.`);
    return;
  }

  // Verificar que tenga datos de este tipo
  const tieneDatos = data.semanas && data.semanas.some(s => (s[tipo] || []).length > 0);
  if (!tieneDatos) {
    console.log(`  ${cat}/${tipo}: sin datos en el JSON, omitiendo.`);
    return;
  }

  console.log(`  ${cat}/${tipo}: borrando sesiones anteriores de origen='importacion'…`);

  // Borrar sesiones previas de esta cat+tipo que vinieron de importación
  const prevSnap = await db.collection("sesiones")
    .where("categoria", "==", cat)
    .where("tipo", "==", tipo)
    .where("origen", "==", "importacion")
    .get();

  const batch1 = db.batch();
  prevSnap.docs.forEach(d => batch1.delete(d.ref));
  if (!prevSnap.empty) await batch1.commit();
  console.log(`  Borradas ${prevSnap.size} sesiones previas.`);

  // Crear sesiones nuevas
  const ahora = admin.firestore.FieldValue.serverTimestamp();
  let total = 0;
  const ADMIN_UID = "AtkErfkQBOS0t3A14UXcmzjBJSH2";

  for (const semana of data.semanas) {
    const sesiones = semana[tipo] || [];

    // Guardar marca de semana solo para el tipo que se importa
    const marcaData = tipo === "campo"
      ? { libreCampo: semana.libreCampo || false, notaCampo: semana.notaCampo || "" }
      : { libreGym:   semana.libreGym   || false, notaGym:   semana.notaGym   || "" };
    const tieneMarca = Object.values(marcaData).some(v => v !== false && v !== "");
    if (tieneMarca) {
      await db.doc(`semanas/${cat}_${semana.n}`).set(
        { categoria: cat, n: semana.n, ...marcaData },
        { merge: true }
      );
    }

    for (const ses of sesiones) {
      const ref = db.collection("sesiones").doc();
      const doc = {
        categoria:    cat,
        tipo:         tipo,
        semana:       semana.n,
        orden:        ses.orden,
        nombre:       ses.nombre || "",
        libre:        ses.libre  || false,
        motivo:       ses.motivo || "",
        bloques:      ses.bloques || [],
        publicado:    true,
        eliminado:    false,
        origen:       "importacion",
        actualizado:  ahora,
        actualizadoPor: ADMIN_UID
      };
      await ref.set(doc);
      total++;
    }
  }

  // Tablas de referencia si las tiene y es "campo" (para no duplicar con gym)
  if (data.tablas && data.tablas.length > 0) {
    const tablasTipo = data.tablas.filter(t => t.tipo === tipo);
    if (tablasTipo.length > 0) {
      const tabRef = db.doc(`tablas/${cat}`);
      const tabSnap = await tabRef.get();
      const existing = tabSnap.exists ? (tabSnap.data().tablas || []) : [];
      // Reemplaza las del mismo tipo, conserva las del otro
      const otras = existing.filter(t => t.tipo !== tipo);
      await tabRef.set({ tablas: [...otras, ...tablasTipo] });
      console.log(`  Tablas de ${tipo} guardadas: ${tablasTipo.length}`);
    }
  }

  console.log(`  ${cat}/${tipo}: ${total} sesiones importadas.`);
}

// ── Main ──────────────────────────────────────────────────
(async () => {
  try {
    await crearTemporadaSiNoExiste();

    for (const cat of cats) {
      for (const tipo of tipos) {
        await importarCatTipo(cat, tipo);
      }
    }

    // Actualizar ultimoCambio para que sync.js corra en la próxima pasada
    await db.doc("config/estado").set(
      { ultimoCambio: admin.firestore.FieldValue.serverTimestamp() },
      { merge: true }
    );
    console.log("config/estado.ultimoCambio actualizado.");
    console.log("Importación completada.");
    process.exit(0);
  } catch (e) {
    console.error("Error:", e);
    process.exit(1);
  }
})();
