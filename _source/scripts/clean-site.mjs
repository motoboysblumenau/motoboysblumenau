// Remove os arquivos gerados pelo build anterior do site (v2/, admin/, rastreio/)
// para não acumular versões antigas no repositório.
import { rmSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..', '..');
for (const dir of ['v2', 'admin', 'rastreio']) {
  rmSync(resolve(root, dir), { recursive: true, force: true });
}
