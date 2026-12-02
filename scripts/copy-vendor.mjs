// Copia la librería JSZip (lector de ZIP para Word/Excel/PowerPoint/OpenDocument/EPUB) desde node_modules a www/vendor
// para que la app la lleve dentro (sin internet). Se ejecuta sola después de `npm install` o a mano con `npm run vendor`.
// Nunca falla: si no está, la app sigue funcionando y esos documentos se abren con "Abrir con…".
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'www', 'vendor');
const from = path.join(root, 'node_modules', 'jszip', 'dist', 'jszip.min.js');

try {
  fs.mkdirSync(out, { recursive: true });
  if (fs.existsSync(from)) {
    fs.copyFileSync(from, path.join(out, 'jszip.min.js'));
    console.log('Lector de documentos: JSZip copiado a www/vendor');
  } else {
    console.warn('Lector de documentos: falta node_modules/jszip (Word, Excel y PowerPoint se abrirán con otra app).');
  }
} catch (e) {
  console.warn(`Lector de documentos: no se pudo copiar JSZip (${e.message}).`);
}
process.exit(0);
