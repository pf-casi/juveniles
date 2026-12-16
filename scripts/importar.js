#!/usr/bin/env node
/**
 * scripts/importar.js
 * Carga import/<CAT>.json a Firestore como sesiones.
 * NUNCA borra sesiones ni pisa registros existentes.
 *
 * Env:
 *   FIREBASE_SERVICE_ACCOUNT  JSON de la cuenta de servicio (secreto del repo)
 *   INPUT_CATEGORIA           "M14" | "M15" | "M16" | "M17" | "M19"
 *   INPUT_TIPO                "campo" | "gym"
 *   INPUT_MODO                "solo-lo-nuevo" (default) | "actualizar-contenido"
 */

import { readFileSync } from "fs";
import { createRequire } from "module";
const require = createRequire(import.meta.url);
const admin = require("firebase-admin");

// ── Inicializar ───────────────────────────────────────────
const svcJson = process.env.FIREBASE_SERVICE_ACCOUNT;
if (!svcJson) { console.error("Falta FIREBASE_SERVICE_ACCOUNT"); process.exit(1); }
admin.initializeApp({ credential: admin.credential.cert(JSON.parse(svcJson)) });
const db = admin.firestore();
db.settings({ ignoreUndefinedProperties: true });

// ── Parámetros ────────────────────────────────────────────
const TODAS_CATS = ["M12","M13","M14","M15","M16","M17","M19","PS"];

const cat  = (process.env.INPUT_CATEGORIA || "").trim();
const tipo = (process.env.INPUT_TIPO      || "").trim() === "gym" ? "gym" : "campo";
const modo = (process.env.INPUT_MODO      || "solo-lo-nuevo").trim();

if (!cat) { console.error("INPUT_CATEGORIA es requerido."); process.exit(1); }
if (!["campo","gym"].includes(tipo)) { console.error("INPUT_TIPO debe ser 'campo' o 'gym'."); process.exit(1); }

const soloNuevo = modo !== "actualizar-contenido";
console.log(`Importando ${cat}/${tipo} | modo: ${modo}`);

// ── config/temporada: crear solo si no existe ─────────────
async function crearTemporadaSiNoExiste() {
  const ref = db.doc("config/temporada");
  const snap = await ref.get();
  if (!snap.exists) {
    await ref.set({
      nombre: "Postemporada 2027",
      categorias: TODAS_CATS,
      inicio: "2026-12-14",
      fin: "2027-01-31",
      finPorCategoria: { "M12": "2027-02-14", "M13": "2027-02-14" }
    });
    console.log("config/temporada creado.");
  } else {
    // Solo agregar PS a categorias si no está, sin tocar nada más
    const cats = snap.data().categorias || [];
    if (!cats.includes("PS")) {
      await ref.update({ categorias: [...cats, "PS"] });
      console.log("config/temporada: PS agregado a categorias.");
    } else {
      console.log("config/temporada ya existe, no se modifica.");
    }
  }
}

// ── Importar ─────────────────────────────────────────────
async function importarCatTipo() {
  const path = `import/${cat}.json`;
  let data;
  try { data = JSON.parse(readFileSync(path, "utf8")); }
  catch (e) { console.log(`  ${path} no encontrado, omitiendo.`); return; }

  const tieneDatos = data.semanas && data.semanas.some(s => (s[tipo] || []).length > 0);
  if (!tieneDatos) { console.log(`  sin datos de tipo '${tipo}' en el JSON.`); return; }

  // Leer TODAS las sesiones existentes de esta cat+tipo (sin importar origen/estado)
  const existSnap = await db.collection("sesiones")
    .where("categoria", "==", cat)
    .where("tipo", "==", tipo)
    .get();

  // Mapa semana_orden → { id, publicado, eliminado }
  const mapaExist = {};
  existSnap.docs.forEach(d => {
    const s = d.data();
    mapaExist[`${s.semana}_${s.orden}`] = { id: d.id, publicado: s.publicado, eliminado: s.eliminado, borrador: !!s.borrador };
  });

  const ahora = admin.firestore.FieldValue.serverTimestamp();
  const ADMIN_UID = "AtkErfkQBOS0t3A14UXcmzjBJSH2";
  let creadas = 0, sinTocar = 0, actualizadas = 0;
  const avisos = [];

  for (const semana of data.semanas) {
    const sesiones = semana[tipo] || [];

    // Marcas de semana (libre, nota) — solo los campos de este tipo
    const marcaData = tipo === "campo"
      ? { libreCampo: semana.libreCampo || false, notaCampo: semana.notaCampo || "" }
      : { libreGym:   semana.libreGym   || false, notaGym:   semana.notaGym   || "" };
    const hayMarca = Object.values(marcaData).some(v => v !== false && v !== "");

    if (hayMarca) {
      if (soloNuevo) {
        // No pisar si ya tienen datos para este tipo
        const marcaSnap = await db.doc(`semanas/${cat}_${semana.n}`).get();
        const exist = marcaSnap.exists ? marcaSnap.data() : {};
        const yaHay = tipo === "campo"
          ? (exist.libreCampo || exist.notaCampo)
          : (exist.libreGym   || exist.notaGym);
        if (!yaHay) {
          await db.doc(`semanas/${cat}_${semana.n}`).set(
            { categoria: cat, n: semana.n, ...marcaData }, { merge: true }
          );
        }
      } else {
        await db.doc(`semanas/${cat}_${semana.n}`).set(
          { categoria: cat, n: semana.n, ...marcaData }, { merge: true }
        );
      }
    }

    for (const ses of sesiones) {
      const k = `${semana.n}_${ses.orden}`;
      const exist = mapaExist[k];

      if (!exist) {
        // No existe → crear con ID nuevo
        await db.collection("sesiones").doc().set({
          categoria: cat, tipo,
          semana: semana.n, orden: ses.orden,
          nombre: ses.nombre || "", libre: ses.libre || false, motivo: ses.motivo || "",
          resumen: ses.resumen || "",
          bloques: ses.bloques || [],
          publicado: true, eliminado: false, origen: "importacion",
          actualizado: ahora, actualizadoPor: ADMIN_UID
        });
        creadas++;
      } else if (soloNuevo) {
        sinTocar++;
      } else {
        // actualizar-contenido: saltar si es borrador sin publicar o si tiene campo "borrador"
        if ((exist.publicado === false && !exist.eliminado) || exist.borrador) {
          avisos.push(`  AVISO sem ${semana.n} orden ${ses.orden} (id=${exist.id}): tiene borrador → no tocada.`);
          sinTocar++; continue;
        }
        // Guardar versión anterior
        const verSnap = await db.collection("sesiones").doc(exist.id).get();
        if (verSnap.exists) {
          await db.collection("sesiones").doc(exist.id)
            .collection("versiones").doc()
            .set({ ...verSnap.data(), guardadoEn: ahora });
        }
        // Actualizar solo contenido (no publicado ni eliminado)
        await db.collection("sesiones").doc(exist.id).update({
          nombre: ses.nombre || "", libre: ses.libre || false,
          motivo: ses.motivo || "", resumen: ses.resumen || "",
          bloques: ses.bloques || [],
          actualizado: ahora, actualizadoPor: ADMIN_UID
        });
        actualizadas++;
      }
    }
  }

  // Sesiones en Firestore que NO vienen en el JSON → solo listado, no se tocan
  const idsEnJson = new Set();
  (data.semanas || []).forEach(s => (s[tipo] || []).forEach(ses => idsEnJson.add(`${s.n}_${ses.orden}`)));
  const noEnJson = existSnap.docs.filter(d => {
    const s = d.data(); return !idsEnJson.has(`${s.semana}_${s.orden}`);
  });
  if (noEnJson.length > 0) {
    console.log(`  ${noEnJson.length} sesión(es) en Firestore que no vienen en el JSON (no tocadas):`);
    noEnJson.forEach(d => {
      const s = d.data();
      console.log(`    id=${d.id} sem=${s.semana} orden=${s.orden} publicado=${s.publicado} eliminado=${s.eliminado}`);
    });
  }

  // Tablas de referencia
  if (data.tablas && data.tablas.length > 0) {
    const tablasTipo = data.tablas.filter(t => t.tipo === tipo);
    if (tablasTipo.length > 0) {
      const tabRef = db.doc(`tablas/${cat}`);
      const tabSnap = await tabRef.get();
      const existing = tabSnap.exists ? (tabSnap.data().tablas || []) : [];
      const yaHayTablas = existing.some(t => t.tipo === tipo);
      if (soloNuevo && yaHayTablas) {
        console.log(`  Tablas de ${tipo}: ya existen, no se pisan (modo solo-lo-nuevo).`);
      } else {
        const otras = existing.filter(t => t.tipo !== tipo);
        await tabRef.set({ tablas: [...otras, ...tablasTipo] });
        console.log(`  Tablas de ${tipo} guardadas: ${tablasTipo.length}`);
      }
    }
  }

  avisos.forEach(a => console.log(a));
  console.log(`  Resultado ${cat}/${tipo}: creadas=${creadas} sin-tocar=${sinTocar} actualizadas=${actualizadas}`);
}

// ── Main ─────────────────────────────────────────────────
(async () => {
  try {
    await crearTemporadaSiNoExiste();
    await importarCatTipo();
    await db.doc("config/estado").set(
      { ultimoCambio: admin.firestore.FieldValue.serverTimestamp() },
      { merge: true }
    );
    console.log("Importación completada.");
    process.exit(0);
  } catch (e) {
    console.error("Error:", e);
    process.exit(1);
  }
})();
