import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.dirname(fileURLToPath(import.meta.url));
const read = p => readFileSync(path.join(root, p), 'utf8');
// Concatenate modules into one scope: drop single-line imports, strip `export `.
const strip = src => src.replace(/^import .*;\s*$/gm, '').replace(/^export (async function|function|const|class|let)/gm, '$1');

const HEADER = `// ==UserScript==
// @name         YouTube Private Share
// @namespace    https://github.com/jnarayan3039/youtubePrivateSharing
// @version      0.2.12
// @description  Share your Private YouTube videos with a list of emails via YouTube Studio
// @match        https://studio.youtube.com/*
// @run-at       document-idle
// @grant        GM_getValue
// @grant        GM_setValue
// ==/UserScript==
`;

export function buildUserscript() {
  const parts = ['src/emails.js', 'src/queue.js', 'src/selectors.js', 'src/studio.js'].map(p => strip(read(p)));
  return `${HEADER}\n${parts.join('\n')}\n${read('userscript/main.js')}`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  mkdirSync(path.join(root, 'dist'), { recursive: true });
  writeFileSync(path.join(root, 'dist/youtube-private-share.user.js'), buildUserscript());
  console.log('wrote dist/youtube-private-share.user.js');
}
