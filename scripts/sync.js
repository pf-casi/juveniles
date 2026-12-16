#!/usr/bin/env node
/**
 * scripts/sync.js
 * Copia Firestore → data/*.json en el repo.
 * Corre desde sync.yml (cada 15 min + manual).
 *
 * Env:
 *   FIREBASE_SERVICE_ACCOUNT  JSON de la cuenta de servicio
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync } from "fs";
import { createRequire } from "module";
const require = createRequire(import.meta.url);
const admin = require("firebase-admin");

// ── Inicializar ───────────────────────────────────────────
const svc = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
admin.initializeApp({ credential: admin.credential.cert(svc) });
const db = admin.firestore();
db.settings({ ignoreUndefinedProperties: true });

const CATS = ["M12","M13","M14","M15","M16","M17","M19","PS"];
const DATA_DIR = "data";

// ── Leer config/estado para saber si hubo cambios ────────
async function run() {
  // 1. Leer config guardada localmente
  const configPath = DATA_DIR + "/config.json";
  let ultimoCambioLocal = null;
  if (existsSync(configPath)) {
    try {
      const local = JSON.parse(readFileSync(configPath, "utf8"));
      ultimoCambioLocal = local.ultimoCambio || null;
    } catch (e) {}
  }

  // 2. Leer un solo documento de Firestore
  const estadoSnap = await db.doc("config/estado").get();
  if (!estadoSnap.exists) {
    console.log("config/estado no existe. Nada que sincronizar.");
    process.exit(0);
  }
  const ultimoCambioRemoto = estadoSnap.data().ultimoCambio
    ? estadoSnap.data().ultimoCambio.toDate().toISOString()
    : null;

  if (ultimoCambioLocal && ultimoCambioLocal === ultimoCambioRemoto) {
    console.log("Sin cambios desde la última copia (" + ultimoCambioLocal + "). Terminando.");
    process.exit(0);
  }

  console.log("Cambio detectado. Leyendo Firestore…");

  // 3. Leer config/temporada
  const tempSnap = await db.doc("config/temporada").get();
  const temp = tempSnap.exists ? tempSnap.data() : {
    nombre: "Postemporada 2027",
    inicio: "2026-12-14",
    fin: "2027-02-14",
    categorias: CATS
  };

  // 4. Generar semanas a partir de las fechas
  function generarSemanas(inicio, fin) {
    const sems = [];
    let d = new Date(inicio + "T12:00:00"), f = new Date(fin + "T12:00:00"), n = 1;
    while (d <= f) {
      const lun = new Date(d);
      let dom = new Date(d); dom.setDate(dom.getDate() + 6);
      if (dom > f) dom = new Date(f);
      sems.push({ n, desde: fmt(lun), hasta: fmt(dom) });
      d.setDate(d.getDate() + 7); n++;
    }
    return sems;
  }
  function fmt(d) {
    // Usar hora Argentina para que los rangos no se corran cuando GitHub corre en UTC
    return new Intl.DateTimeFormat("sv-SE",{timeZone:"America/Argentina/Buenos_Aires"}).format(d);
  }

  // 5. Para cada categoría, leer sesiones publicadas y construir el JSON
  if (!existsSync(DATA_DIR)) mkdirSync(DATA_DIR);

  // semanas base (usadas para leer semMarcas, se reemplaza por cat abajo)

  // Leer datos de semanas especiales (libres, notas)
  const semanasSnap = await db.collection("semanas").get();
  const semMarcas = {}; // "M17_1" → datos
  semanasSnap.docs.forEach(d => { semMarcas[d.id] = d.data(); });

  // Leer tablas de referencia
  const tablasSnap = await db.collection("tablas").get();
  const tablasMap = {}; // "M17" → [{tipo,titulo,...}]
  tablasSnap.docs.forEach(d => { tablasMap[d.id] = d.data().tablas || []; });

  let algoCambio = false;

  for (const cat of (temp.categorias || CATS)) {
    // Fin de temporada: por categoría si está definido, sino el general
    const finCat = (temp.finPorCategoria && temp.finPorCategoria[cat]) || temp.fin;
    const semanas = generarSemanas(temp.inicio, finCat);
    // Leer sesiones publicadas y no eliminadas
    const sesSnap = await db.collection("sesiones")
      .where("categoria", "==", cat)
      .where("publicado", "==", true)
      .where("eliminado", "==", false)
      .get();

    // Indexar por semana+tipo
    const idx = {}; // semana → { campo: [], gym: [] }
    sesSnap.docs.forEach(d => {
      const s = d.data();
      const sem = s.semana;
      if (!idx[sem]) idx[sem] = { campo: [], gym: [] };
      const tipo = s.tipo === "gym" ? "gym" : "campo";
      idx[sem][tipo].push({
        id: d.id,
        orden: s.orden || 1,
        nombre: s.nombre || "",
        libre: s.libre || false,
        motivo: s.motivo || "",
        resumen: s.resumen || "",
        bloques: s.bloques || []
      });
    });

    // Ordenar cada array por orden
    Object.values(idx).forEach(sem => {
      sem.campo.sort((a,b) => a.orden - b.orden);
      sem.gym.sort((a,b) => a.orden - b.orden);
    });

    // Construir JSON final
    const semanasData = semanas.map(s => {
      const marca = semMarcas[cat + "_" + s.n] || {};
      const entry = {
        n: s.n,
        desde: s.desde,
        hasta: s.hasta,
        libreCampo: marca.libreCampo || false,
        notaCampo: marca.notaCampo || "",
        libreGym: marca.libreGym || false,
        notaGym: marca.notaGym || "",
        campo: (idx[s.n] || {}).campo || [],
        gym: (idx[s.n] || {}).gym || []
      };
      return entry;
    });

    const horarioGym = (temp.horariosGym || {})[cat] || null;
    const output = {
      categoria: cat,
      actualizado: ultimoCambioRemoto,
      ...(horarioGym ? { horarioGym } : {}),
      tablas: tablasMap[cat] || [],
      semanas: semanasData
    };

    // Comparar con el archivo existente
    const outPath = DATA_DIR + "/" + cat + ".json";
    const outStr = JSON.stringify(output, null, 2);
    let cambio = true;
    if (existsSync(outPath)) {
      try {
        const anterior = readFileSync(outPath, "utf8");
        const anteriorObj = JSON.parse(anterior);
        // Ignorar el campo actualizado para comparar
        const sinFecha = JSON.stringify({...output, actualizado: null});
        const sinFechaAnterior = JSON.stringify({...anteriorObj, actualizado: null});
        if (sinFecha === sinFechaAnterior) cambio = false;
      } catch (e) {}
    }

    if (cambio) {
      writeFileSync(outPath, outStr, "utf8");
      console.log("  " + cat + ".json actualizado.");
      algoCambio = true;
    } else {
      console.log("  " + cat + ".json sin cambios.");
    }
  }

  // Actualizar config.json local
  writeFileSync(configPath, JSON.stringify({ ultimoCambio: ultimoCambioRemoto }, null, 2), "utf8");

  if (!algoCambio) {
    console.log("Ningún archivo cambió. No se hace commit.");
    // Salir con código especial para que el workflow sepa
    process.exit(2);
  }

  console.log("Archivos actualizados.");
  process.exit(0);
}

run().catch(e => { console.error(e); process.exit(1); });
