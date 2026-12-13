import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url)), dist = path.join(here, '..', 'dist');
if (!fs.existsSync(path.join(dist, 'index.html'))) { console.error('Run "npm install && npm run build" in the project root first.'); process.exit(1); }
fs.rmSync(path.join(here, 'www'), { recursive: true, force: true });
fs.cpSync(dist, path.join(here, 'www'), { recursive: true });
console.log('prepared');
