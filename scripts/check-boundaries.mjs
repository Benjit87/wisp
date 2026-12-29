import path from 'node:path';
import ts from 'typescript';

const config = ts.readConfigFile('tsconfig.json', ts.sys.readFile);
const { fileNames, options } = ts.parseJsonConfigFileContent(config.config, ts.sys, process.cwd());
const allowed = {
  frontend: ['frontend', 'shared'],
  backend: ['backend', 'shared'],
  shared: ['shared'],
  sandbox: ['sandbox','shared','frontend'],
};

function layer(file) {
  return path.relative('src', file).split(path.sep)[0];
}

for (const file of fileNames) {
  const targets = file.endsWith('/sandbox/worker.ts') ? ['backend','shared'] : allowed[layer(file)];
  if (!targets) continue;
  const source = ts.createSourceFile(file, ts.sys.readFile(file), ts.ScriptTarget.Latest);
  function visit(node) {
    const specifier = ts.isImportDeclaration(node) || ts.isExportDeclaration(node)
      ? node.moduleSpecifier
      : ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword
        ? node.arguments[0]
        : undefined;
    if (specifier && ts.isStringLiteral(specifier)) {
      const { resolvedModule } = ts.resolveModuleName(specifier.text, file, options, ts.sys);
      if (resolvedModule && !resolvedModule.isExternalLibraryImport) {
        const target = layer(resolvedModule.resolvedFileName);
        if (target !== '..' && !targets.includes(target)) {
          console.error(path.relative('.', file) + ' cannot import ' + specifier.text);
          process.exitCode = 1;
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
}
