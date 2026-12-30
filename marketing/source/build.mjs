// Rebuild the kit: node build.mjs. Screenshots are reused as they are (see README to retake them).
import { spawn } from 'node:child_process';
const run = (...args) => new Promise((ok, fail) => spawn(process.execPath, args, { stdio: 'inherit', cwd: import.meta.dirname }).on('exit', (code) => (code ? fail(new Error(`${args.join(' ')} failed`)) : ok())));
await Promise.all([run('posters.mjs'), run('logos.mjs')]);
await run('visuals.mjs');
await Promise.all([run('video.mjs', 'portrait'), run('video.mjs', 'landscape'), run('video.mjs', 'sting')]);
await run('docs.mjs');
