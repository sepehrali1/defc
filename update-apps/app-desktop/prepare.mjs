// copies the built site, the bridge and the engines next to the Electron app
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url)), root = path.join(here, '..');
const cp = (a, b) => { fs.rmSync(b, { recursive: true, force: true }); fs.cpSync(a, b, { recursive: true }); };
if (!fs.existsSync(path.join(root, 'dist', 'index.html'))) { console.error('Run "npm install && npm run build" in the project root first.'); process.exit(1); }
cp(path.join(root, 'dist'), path.join(here, 'site'));
fs.mkdirSync(path.join(here, 'server'), { recursive: true });
fs.copyFileSync(path.join(root, 'server', 'bridge.mjs'), path.join(here, 'server', 'bridge.mjs'));
cp(path.join(root, 'desktop', 'tools'), path.join(here, 'tools'));
console.log('prepared');
