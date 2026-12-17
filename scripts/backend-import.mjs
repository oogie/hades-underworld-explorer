#!/usr/bin/env node
// Neemt een nieuwe release van de compute engine over in backend/. De release komt uit een checkout
// van de repo waarin de plotsoftware naar WebAssembly wordt gecompileerd (niet publiek); wie de app
// alleen bouwt of aanpast heeft dit script niet nodig, backend/ staat in git.
// Draait als `npm run backend:import`; daarna maakt `npm run models` de gzip-versies.
//
//   backend/wasm-runtime/<releaseId>/   worker, contracten, wasm-artifacts, manifesten
//   backend/{client.mjs,client.js,protocol.js}   de browserclient waar wasm_backend.js op bouwt
//   backend/current.json                welke release actief is
//
// Bron is standaard hades_backend_release/ in deze map; HADES_BACKEND_SOURCE overschrijft dat.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = process.env.HADES_BACKEND_SOURCE || path.join(ROOT, 'hades_backend_release');
const BACKEND = path.join(ROOT, 'backend');
const CLIENT_FILES = ['client.mjs', 'client.js', 'protocol.js'];

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

const currentFile = path.join(SOURCE, 'releases/wasm-runtime/current.json');
if (!fs.existsSync(currentFile))
    throw new Error(`geen actieve release gevonden: ${currentFile}`);

const current = readJson(currentFile);
const releaseDir = path.join(SOURCE, 'releases/wasm-runtime', current.releaseId);
const manifest = readJson(path.join(releaseDir, 'release-manifest.json'));

if (manifest.releaseId !== current.releaseId)
    throw new Error('current.json en release-manifest.json komen niet overeen');

const runtimeRoot = path.join(BACKEND, 'wasm-runtime');
fs.rmSync(runtimeRoot, { recursive: true, force: true });
fs.cpSync(releaseDir, path.join(runtimeRoot, current.releaseId), { recursive: true });

for (const name of CLIENT_FILES)
    fs.copyFileSync(path.join(SOURCE, 'runtime/browser_backend', name), path.join(BACKEND, name));

fs.writeFileSync(path.join(BACKEND, 'current.json'), JSON.stringify({
    schemaVersion: current.schemaVersion,
    releaseId: current.releaseId,
    profile: current.profile,
    sourceRevision: manifest.sourceRevision,
    contractVersion: manifest.contractVersion,
    protocolVersion: manifest.protocolVersion,
}, null, 2) + '\n');

console.log(`compute engine ${current.releaseId} -> backend/wasm-runtime/`);
