#!/usr/bin/env node
/**
 * scripts/backup.js
 * Exporta Firestore a JSON. El workflow backup.yml clona
 * pf-casi/juveniles-backup (repo PRIVADO), escribe los archivos ahí
 * y hace push con la deploy key BACKUP_DEPLOY_KEY.
 * Este script NUNCA toca el repo público juveniles.
 *
 * Env:
 *   FIREBASE_SERVICE_ACCOUNT  JSON de la cuenta de servicio (secreto)
 */

import { mkdirSync, writeFileSync } from "fs";
import { createRequire } from "module";
const require = createRequire(import.meta.url);
const admin   = require("firebase-admin");

const sa = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
admin.initializeApp({ credential: admin.credential.cert(sa) });
const db = admin.firestore();

const hoy = new Date().toISOString().slice(0, 10); // YYYY-MM-DD
const DIR = `../juveniles-backup/${hoy}`;          // repo privado clonado al lado
mkdirSync(DIR, { recursive: true });

async function exportar(nombre, fn) {
  const data = await fn();
  writeFileSync(`${DIR}/${nombre}.json`, JSON.stringify(data, null, 2));
  console.log(`${nombre}: ${Array.isArray(data) ? data.length + " docs" : "ok"}`);
}

await exportar("sesiones", async () => {
  const snap = await db.collection("sesiones").get();
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
});

await exportar("versiones", async () => {
  const snap = await db.collectionGroup("versiones").get();
  return snap.docs.map(d => ({
    id: d.id, sesionId: d.ref.parent.parent.id, ...d.data()
  }));
});

await exportar("registros", async () => {
  const snap = await db.collection("registros").get();
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
});

await exportar("tablas", async () => {
  const snap = await db.collection("tablas").get();
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
});

await exportar("semanas", async () => {
  const snap = await db.collection("semanas").get();
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
});

await exportar("config", async () => {
  const snap = await db.collection("config").get();
  return snap.docs.reduce((acc, d) => { acc[d.id] = d.data(); return acc; }, {});
});

await exportar("usuarios", async () => {
  const snap = await db.collection("usuarios").get();
  return snap.docs.map(d => {
    const { nombre, rol, categorias, activo } = d.data();
    return { id: d.id, nombre, rol, categorias, activo }; // sin email ni datos sensibles extra
  });
});

console.log(`Backup completo → ${DIR}/`);
