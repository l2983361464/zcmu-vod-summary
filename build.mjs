// 构建：lib/index.js（宿主 ESM）+ lib/client.js（浏览器模块，window.__ModuleLoader__.load 包裹）
// 并把转写/抽帧脚本复制到 lib/ 同级，供宿主以 new URL('./xxx.py', import.meta.url) 找。
import { copyFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as esbuild from 'esbuild'

const here = dirname(fileURLToPath(import.meta.url))
const pkg = JSON.parse(await (await import('node:fs/promises')).readFile(join(here, 'package.json'), 'utf8'))

mkdirSync(join(here, 'lib'), { recursive: true })

await esbuild.build({
  entryPoints: [join(here, 'src/host/index.js')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  outfile: join(here, 'lib/index.js'),
  external: ['@deepseek-ai/*', 'node:*'],
  sourcemap: false,
  minify: true,
  logLevel: 'warning',
  legalComments: 'none',
})

const banner = `window.__ModuleLoader__.load({
	id: ${JSON.stringify(pkg.name)},
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
`
const footer = `
		return module.exports;
	}
});
`

await esbuild.build({
  entryPoints: [join(here, 'src/client/index.jsx')],
  bundle: true,
  platform: 'browser',
  format: 'cjs',
  target: 'chrome120',
  jsx: 'automatic',
  jsxImportSource: 'react',
  outfile: join(here, 'lib/client.js'),
  external: ['react', 'react/jsx-runtime', 'react-dom', 'react-dom/client', '@deepseek-ai/*'],
  sourcemap: false,
  minify: true,
  logLevel: 'warning',
  legalComments: 'none',
  banner: { js: banner },
  footer: { js: footer },
})

copyFileSync(join(here, 'src/host/transcribe.py'), join(here, 'lib/transcribe.py'))
copyFileSync(join(here, 'src/host/frames.py'), join(here, 'lib/frames.py'))
copyFileSync(join(here, 'src/host/docx_export.py'), join(here, 'lib/docx_export.py'))
copyFileSync(join(here, 'src/host/pack_archive.py'), join(here, 'lib/pack_archive.py'))

for (const file of ['lib/index.js', 'lib/client.js', 'lib/transcribe.py', 'lib/frames.py', 'lib/docx_export.py', 'lib/pack_archive.py']) {
  const { size } = await import('node:fs/promises').then((m) => m.stat(join(here, file)))
  console.log(`${file}  ${(size / 1024).toFixed(1)} KB`)
}
