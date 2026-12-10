// Inline css + js into one self-contained HTML file: dist/bend-simulator.html
// Usage: node build.mjs
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
let html = readFileSync(join(root, 'index.html'), 'utf8');
html = html.replace(/<link rel="stylesheet" href="([^"?]+)(\?[^"]*)?">/g, (_, f) => `<style>\n${readFileSync(join(root, f), 'utf8')}\n</style>`);
html = html.replace(/<script src="([^"?]+)(\?[^"]*)?"><\/script>/g, (_, f) => `<script>\n${readFileSync(join(root, f), 'utf8').replace(/<\/script/gi, '<\\/script')}\n</script>`);
mkdirSync(join(root, 'dist'), { recursive: true });
writeFileSync(join(root, 'dist', 'bend-simulator.html'), html);
console.log('dist/bend-simulator.html', (html.length / 1024).toFixed(1), 'KB');
