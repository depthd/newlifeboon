import { build } from 'vite';
import { readFile, mkdir, writeFile, copyFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

const output = resolve(process.argv[2] ?? 'build/moscow.html');
async function standalone(template, entry, destination, name) {
  const bundle = await build({
    configFile: false,
    logLevel: 'error',
    build: {
      write: false,
      target: 'es2022',
      lib: { entry, name, formats: ['iife'] },
    },
  });
  const script = bundle[0].output.find((c) => c.type === 'chunk' && c.isEntry);
  const page = await readFile(template, 'utf8');
  if (!script) throw Error('Не найдена сборка карты');
  await mkdir(dirname(destination), { recursive: true });
  await writeFile(
    destination,
    page.replace(
      '<script type="module" src="./' + entry + '"></script>',
      () => '<script>' + script.code.replace(/<\/script/gi, '<\\/script') + '</script>',
    ),
  );
  console.log(destination);
}
await standalone('moscow.html', 'src/city/moscow/view.ts', output, 'MoscowPlan');
// Keep links to earlier builds working, including links to a particular entrance or bridge deck.
await copyFile('moscow-game.html', resolve(dirname(output), 'moscow-game.html'));
