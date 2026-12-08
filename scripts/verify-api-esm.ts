/**
 * Vercel transpiles each api/*.ts file to JS and runs it as Node ESM
 * (package.json "type": "module"). Relative imports without a .js extension
 * crash the function at boot with ERR_MODULE_NOT_FOUND, before the handler runs.
 *
 * This check:
 *   1. Requires every relative import in the api/* graph to end in .js
 *   2. Transpiles that graph the way the runtime does (no bundling, specifiers kept)
 *   3. Imports each built function with Node's own ESM loader
 *
 * Run: npx tsx scripts/verify-api-esm.ts
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const API_DIR = path.join(ROOT, 'api');
const OUT_DIR = path.join(ROOT, '.api-esm-check');

function assert(cond: unknown, message: string): asserts cond {
  if (!cond) throw new Error(message);
}

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:\\])\/\/.*$/gm, '$1');
}

/** Relative module specifiers: static `from '…'` and dynamic import('…'). */
export function relativeSpecifiers(source: string): string[] {
  const text = stripComments(source);
  const found: string[] = [];
  const fromRe = /\bfrom\s+['"](\.[^'"]+)['"]/g;
  const dynRe = /\bimport\(\s*['"](\.[^'"]+)['"]\s*\)/g;
  for (const re of [fromRe, dynRe]) {
    let match: RegExpExecArray | null;
    while ((match = re.exec(text))) found.push(match[1]);
  }
  return found;
}

export function specifierHasNodeExtension(specifier: string): boolean {
  return /\.(js|json|node)$/.test(specifier);
}

function walkTs(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) files.push(...walkTs(full));
    else if (entry.endsWith('.ts') && !entry.endsWith('.d.ts')) files.push(full);
  }
  return files;
}

function resolveRelative(fromFile: string, specifier: string): string {
  const target = path.resolve(path.dirname(fromFile), specifier);
  const noExt = specifier.replace(/\.(js|ts|tsx)$/, '');
  const base = specifier.endsWith('.js') || specifier.endsWith('.ts') || specifier.endsWith('.tsx')
    ? path.resolve(path.dirname(fromFile), noExt)
    : target;
  const candidates = [
    `${base}.ts`,
    `${base}.tsx`,
    path.join(base, 'index.ts'),
    `${base}.js`,
  ];
  const hit = candidates.find(candidate => existsSync(candidate));
  if (!hit) {
    throw new Error(`${path.relative(ROOT, fromFile)} imports ${specifier}, which does not resolve to a file`);
  }
  return hit;
}

function serverGraph(entries: string[]): string[] {
  const seen = new Set<string>();
  const visit = (file: string) => {
    const abs = path.resolve(file);
    if (seen.has(abs)) return;
    seen.add(abs);
    const source = readFileSync(abs, 'utf8');
    for (const specifier of relativeSpecifiers(source)) {
      visit(resolveRelative(abs, specifier));
    }
  };
  entries.forEach(visit);
  return [...seen];
}

function emitGraph(files: string[]): void {
  rmSync(OUT_DIR, { recursive: true, force: true });
  for (const file of files) {
    const source = readFileSync(file, 'utf8');
    const transpiled = ts.transpileModule(source, {
      fileName: file,
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ES2022,
        sourceMap: false,
      },
    });
    const rel = path.relative(ROOT, file).replace(/\.tsx?$/, '.js');
    const outFile = path.join(OUT_DIR, rel);
    mkdirSync(path.dirname(outFile), { recursive: true });
    writeFileSync(outFile, transpiled.outputText);
  }
}

function selfTest(): void {
  const specs = relativeSpecifiers(`
    import { a } from './foo';
    import type { B } from '../types';
    export { c } from './bar.js';
    const load = () => import('./dyn');
    // import { ignored } from './comment';
  `);
  assert(specs.join(',') === './foo,../types,./bar.js,./dyn', `specifier scan got ${specs.join(',')}`);
  assert(!specifierHasNodeExtension('./foo') && specifierHasNodeExtension('./foo.js'), 'extension rule');
  assert(!specifierHasNodeExtension('./file.ts'), '.ts is not a Node ESM extension');
}

async function importBuilt(apiFiles: string[]): Promise<string[]> {
  const failures: string[] = [];
  for (const file of apiFiles) {
    const rel = path.relative(ROOT, file).replace(/\.tsx?$/, '.js');
    const built = path.join(OUT_DIR, rel);
    try {
      await import(pathToFileURL(built).href);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      failures.push(`${rel}: ${message}`);
    }
  }
  return failures;
}

async function main(): Promise<void> {
  selfTest();
  const apiFiles = walkTs(API_DIR);
  assert(apiFiles.some(file => file.endsWith(`${path.sep}camera.ts`)), 'api/camera.ts is part of the check');
  assert(apiFiles.some(file => file.endsWith('auth-provision.ts')), 'api/auth-provision.ts is part of the check');

  const graph = serverGraph(apiFiles);
  const missing: string[] = [];
  for (const file of graph) {
    for (const specifier of relativeSpecifiers(readFileSync(file, 'utf8'))) {
      if (!specifierHasNodeExtension(specifier)) {
        missing.push(`${path.relative(ROOT, file)} → ${specifier}`);
      }
    }
  }
  if (missing.length) {
    console.error('Relative imports in the Vercel function graph need a .js extension:');
    for (const line of missing) console.error(`  ${line}`);
    process.exit(1);
  }

  emitGraph(graph);
  const cameraJs = readFileSync(path.join(OUT_DIR, 'api/camera.js'), 'utf8');
  assert(cameraJs.includes('../utils/userRecords.js'), 'built camera.js keeps the .js specifier');
  assert(!cameraJs.includes("from '../utils/userRecords'"), 'built camera.js must not keep an extensionless import');

  const failures = await importBuilt(apiFiles);
  if (failures.length) {
    console.error('Node ESM could not load a built API function:');
    for (const line of failures) console.error(`  ${line}`);
    process.exit(1);
  }
  console.log(`api esm check passed (${apiFiles.length} functions, ${graph.length} modules)`);
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
