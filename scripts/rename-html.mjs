// Renombra dist-html/index.html a dist-html/visor360.html (el archivo que se descarga y se abre con doble clic).
import { renameSync } from 'node:fs';
renameSync('dist-html/index.html', 'dist-html/visor360.html');
console.log('✓ dist-html/visor360.html');
