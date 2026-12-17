// Waar de actieve release van de compute engine staat (backend/), voor tests die de echte
// contracten ervan gebruiken.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const current = JSON.parse(fs.readFileSync(path.join(ROOT, 'backend/current.json'), 'utf8'));
export const releaseDir = path.join(ROOT, 'backend/wasm-runtime', current.releaseId);
export const manifest = JSON.parse(fs.readFileSync(path.join(releaseDir, 'backend_model_manifest.json'), 'utf8'));

//De UMD-modules van de release zijn in node CommonJS. tomo_browser/model_resolver.js require't
//daarbij paden uit de bronboom van de backend (../../runtime/shared/...) die in de verpakte
//release niet bestaan; hier vertalen we die naar de wortel van de release.
import { createRequire } from 'node:module';
import vm from 'node:vm';

const nodeRequire = createRequire(import.meta.url);

export function requireRelease(relativePath) {
    const file = path.join(releaseDir, relativePath);
    const source = fs.readFileSync(file, 'utf8');
    const localRequire = (spec) => {
        const fixed = spec.replace(/^(\.\.\/)+runtime\/shared\//, () => path.relative(path.dirname(file), releaseDir) + '/' || './');
        return nodeRequire(path.resolve(path.dirname(file), fixed));
    };
    const module = { exports: {} };
    vm.runInThisContext(`(function (module, exports, require) {${source}\n})`, { filename: file })(module, module.exports, localRequire);
    return module.exports;
}
