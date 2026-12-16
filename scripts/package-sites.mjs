import { cp, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// Only the compiled Vite client is exposed to the Sites asset binding.
const dir = 'site-output';
await mkdir(join(dir, 'dist/server'), { recursive: true });
await cp('.openai/hosting.json', join(dir, '.openai/hosting.json'));
await writeFile(
  join(dir, 'dist/server/index.js'),
  `export default {
  async fetch(request, env) {
    return env.ASSETS.fetch(request);
  }
};
`,
);
