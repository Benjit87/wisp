import { readThemes } from './theme';
import { pageTheme } from '../../shared/design';
import type { ISourceProvider } from '../storage/common';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { transformScript } from './transform';
import { parseSync, transformAsync } from '@babel/core';
import { aliases, coreExports, sharedModules } from './module-registry';
import refreshPlugin from 'react-refresh/babel';
import { parse } from 'es-module-lexer/js';
import MagicString from 'magic-string';
import remapping, { type SourceMapInput } from '@jridgewell/remapping';

const extensions = ['.tsx', '.ts', '.jsx', '.js', '.css'];

interface SourceModule {
  file: string;
  source: string;
  code: string;
  map?: SourceMapInput;
  imports: { start: number; end: number; dynamic: boolean; target: string; names: string[]; star: boolean }[];
  exports: string[];
}

interface PublishedModule extends SourceModule {
  url: string;
}

interface PageRevision {
  entry: string;
  modules: Map<string, PublishedModule>;
}

function moduleURL(prefix: string, file: string, revision: number | string) {
  return prefix + file.split('/').map(encodeURIComponent).join('/') + '?v=' + revision;
}

function diagnostic(file: string, cause: unknown) {
  const error = cause as { loc?: { line: number; column: number }; message?: string };
  const location = error.loc ? `:${error.loc.line}:${error.loc.column}` : '';
  return new Error(`${file}${location}: ${error.message ?? String(cause)}`);
}

async function resolveLocal(provider: ISourceProvider, owner: string, importer: string, specifier: string) {
  const candidate = path.posix.normalize(path.posix.join(path.posix.dirname(importer), specifier));
  if (!candidate.startsWith(owner + '/')) throw new Error('Page imports must remain inside their owning page');
  for (const file of [candidate, ...extensions.map(ext => candidate + ext), ...extensions.map(ext => path.posix.join(candidate, 'index' + ext))]) {
    if (!(await provider.exists(file))) continue;
    if (!extensions.includes(path.posix.extname(file))) throw new Error('Unsupported module type: ' + specifier);
    if (file === pageTheme(owner)) throw new Error('Use usePageTheme from @core instead of importing theme.ts');
    return file;
  }
  throw new Error('Cannot resolve ' + specifier);
}

export class ModuleCompiler {
  constructor(
    private readonly provider: ISourceProvider,
    private readonly prefix = '/__modules/',
    private readonly identity = '',
    private readonly contentVersion?: string,
    private readonly outputURL = moduleURL,
  ) {}

  private readonly pages = new Map<string, PageRevision>();
  private readonly outputs = new Map<string, string>();
  private readonly sourceCache = new Map<string, SourceModule>();
  private revision = 0;
  themeErrors: string[] = [];

  getEntry(page: string) { return this.pages.get(page)?.entry; }
  getOutput(url: string) { return this.outputs.get(url); }
  getCompiledOutputs() { return Object.fromEntries(this.outputs); }

  private moduleRevision(file: string, modules: Map<string, SourceModule>, revision: number) {
    if (!this.contentVersion) return revision;
    // Hash the transitive dependency closure in stable order, including cycles.
    const reachable = new Set<string>();
    const visit = (name: string) => {
      if (reachable.has(name) || !modules.has(name)) return;
      reachable.add(name);
      for (const dependency of modules.get(name)!.imports) visit(dependency.target);
    };
    visit(file);
    const input = [...reachable].sort().map(name => {
      const module = modules.get(name)!;
      return [name, module.code, module.map, module.imports];
    });
    return createHash('sha256').update(this.contentVersion).update(JSON.stringify(input)).digest('hex');
  }

  private async transformModule(owner: string, file: string): Promise<SourceModule> {
    const source = await this.provider.readFile(file);
    const cached = this.sourceCache.get(file);
    // Resolve imports again on each stage so additions and deletions are observed.
    let code = cached?.source === source ? cached.code : undefined;
    let map = cached?.source === source ? cached.map : undefined;
    try {
      if (code === undefined) {
        if (file.endsWith('.css')) {
          code = `const id = ${JSON.stringify(this.identity + file)};
let style = [...document.querySelectorAll('style[data-wisp]')].find(node => node.dataset.wisp === id);
if (!style) { style = document.createElement('style'); style.dataset.wisp = id; document.head.append(style); }
style.textContent = ${JSON.stringify(source)};
export default style;`;
        } else {
          const script = await transformScript(source, file);
          const relative = this.identity + file;
          const refreshed = await transformAsync(script, {
            filename: file, plugins: [[refreshPlugin, { skipEnvCheck: true }]],
            babelrc: false, configFile: false, sourceMaps: true,
          });
          code = `import { Refresh as __wispRefresh } from "@core";
const $RefreshReg$ = (type, id) => __wispRefresh.register(type, ${JSON.stringify(relative + ':')} + id);
const $RefreshSig$ = __wispRefresh.createSignatureFunctionForTransform;
${refreshed?.code ?? script}`;
          if (refreshed?.map) map = JSON.stringify({ ...refreshed.map, mappings: ';;;' + refreshed.map.mappings });
        }
      }
      const [imports, exports] = parse(code);
      const syntax = parseSync(code, { sourceType: 'module', babelrc: false, configFile: false })!.program.body;
      const resolved: SourceModule['imports'] = [];
      for (const imported of imports) {
        if (imported.d === -2) continue;
        const specifier = imported.n;
        if (!specifier) throw new Error('Dynamic imports must use a literal module specifier');
        const shared = sharedModules.get(specifier);
        const target = shared ? '/__shared/' + shared + '.js'
          : specifier.startsWith('.') ? await resolveLocal(this.provider, owner, file, specifier)
          : (() => { throw new Error('Unsupported shared import: ' + specifier); })();
        const statement = syntax.find(node => node.start === imported.ss);
        const names: string[] = [];
        if (statement?.type === 'ImportDeclaration') {
          for (const binding of statement.specifiers) {
            if (binding.type === 'ImportDefaultSpecifier') names.push('default');
            if (binding.type === 'ImportSpecifier') names.push(binding.imported.type === 'Identifier' ? binding.imported.name : binding.imported.value);
          }
        }
        if (statement?.type === 'ExportNamedDeclaration') {
          for (const binding of statement.specifiers) {
            if (binding.type === 'ExportSpecifier') names.push(binding.local.name);
          }
        }
        resolved.push({ start: imported.s, end: imported.e, dynamic: imported.d >= 0, target, names, star: statement?.type === 'ExportAllDeclaration' });
      }
      const module = { file, source, code, map, imports: resolved, exports: exports.map(item => item.n) };
      this.sourceCache.set(file, module);
      return module;
    } catch (cause) { throw diagnostic(file, cause); }
  }

  async compile(page: string): Promise<string | undefined> {
    if (!/^[a-zA-Z0-9_-]+$/.test(page)) throw new Error('Unknown page');
    const owner = page;
    const entry = owner + '/index.tsx';
    if (!(await this.provider.exists(entry))) throw new Error('Missing page entry: ' + entry);
    const modules = new Map<string, SourceModule>();
    const visit = async (file: string) => {
      if (modules.has(file)) return;
      const module = await this.transformModule(owner, file);
      modules.set(file, module);
      for (const imported of module.imports) {
        if (!imported.target.startsWith('/__shared/')) await visit(imported.target);
      }
    };
    await visit(entry);
    const layers = await readThemes(this.provider, page);
    this.themeErrors = layers.errors ?? [];
    const metadata = JSON.stringify(layers);
    const original = modules.get(entry)!;
    // Keep the transform cache pristine. Theme metadata participates in the entry content hash.
    modules.set(entry, { ...original, code: original.code + '\nexport const __wispTheme = ' + metadata + ';',
      source: original.source + '\0' + metadata });

    const hasExport = (target: string, name: string, visited = new Set<string>()): boolean => {
      if (target.startsWith('/__shared/')) {
        const shared = path.basename(target, '.js');
        if (shared === 'core') return coreExports.includes(name);
        const alias = aliases[shared];
        return alias.names.includes(name) || (name === 'default' && !!alias.defaultExport);
      }
      if (visited.has(target)) return false;
      visited.add(target);
      const module = modules.get(target)!;
      return module.exports.includes(name) || (name !== 'default' && module.imports.some(imported => imported.star && hasExport(imported.target, name, visited)));
    };
    for (const module of modules.values()) {
      for (const imported of module.imports) {
        for (const name of imported.names) {
          if (!hasExport(imported.target, name)) throw diagnostic(module.file, new Error('Module does not export ' + name + ': ' + imported.target));
        }
      }
    }
    if (!hasExport(entry, 'default')) throw diagnostic(entry, new Error('Page must have a default export'));

    const previous = this.pages.get(page);
    const changed = new Set<string>();
    for (const [file, module] of modules) {
      const old = previous?.modules.get(file);
      if (!old || old.source !== module.source || JSON.stringify(old.imports) !== JSON.stringify(module.imports)) changed.add(file);
    }
    if (!changed.size && previous) return undefined;

    // Native ESM instances retain their original imports: reissue importers of changed modules.
    let propagated = true;
    while (propagated) {
      propagated = false;
      for (const [file, module] of modules) {
        if (!changed.has(file) && module.imports.some(imported => changed.has(imported.target))) {
          changed.add(file);
          propagated = true;
        }
      }
    }
    const revision = ++this.revision;
    const published = new Map<string, PublishedModule>();
    for (const [file, module] of modules) {
      published.set(file, { ...module, url: changed.has(file) ? this.outputURL(this.prefix, file, this.moduleRevision(file, modules, revision)) : previous!.modules.get(file)!.url });
    }
    const staged = new Map<string, string>();
    for (const file of changed) {
      const module = published.get(file)!;
      const output = new MagicString(module.code);
      for (const imported of module.imports) {
        const url = published.get(imported.target)?.url ?? (this.contentVersion ? imported.target + '?v=' + this.contentVersion : imported.target);
        output.overwrite(imported.start, imported.end, imported.dynamic ? JSON.stringify(url) : url);
      }
      let code = output.toString();
      if (module.map) {
        const rewriteMap = output.generateMap({ source: module.file, hires: true });
        const map = remapping([JSON.parse(rewriteMap.toString()), module.map], () => null);
        code += '\n//# sourceMappingURL=data:application/json;base64,' + Buffer.from(map.toString()).toString('base64');
      }
      staged.set(module.url, code);
    }
    for (const [url, code] of staged) this.outputs.set(url, code);
    const entryUrl = published.get(entry)!.url;
    this.pages.set(page, { entry: entryUrl, modules: published });
    return entryUrl;
  }
}
