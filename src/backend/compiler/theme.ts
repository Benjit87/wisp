import { parseSync, type types as t } from '@babel/core';
import { defaults, pageTheme, workspaceTheme, type Layers, type PageTheme } from '../../shared/design';
import type { ISourceProvider } from '../storage/common';

const schema = defaults(false);

function invalid(node: t.Node, message: string): never {
  const loc = node.loc?.start;
  throw new Error(`${loc?.line ?? 1}:${(loc?.column ?? 0) + 1}: ${message}`);
}

function properties(node: t.Node) {
  if (node.type !== 'ObjectExpression') return invalid(node, 'Expected a literal object');
  const result = new Map<string, t.Expression>();
  for (const field of node.properties) {
    if (
      field.type !== 'ObjectProperty' ||
      field.computed ||
      field.shorthand ||
      (field.key.type !== 'Identifier' && field.key.type !== 'StringLiteral')
    )
      return invalid(field, 'Only explicit literal properties are allowed');
    const key = field.key.type === 'Identifier' ? field.key.name : field.key.value;
    if (result.has(key)) return invalid(field, 'Duplicate key ' + key);
    result.set(key, field.value as t.Expression);
  }
  return result;
}

function validValue(group: string, key: string, value: string | number) {
  if (typeof value === 'number') {
    const [min, max] =
      key === 'lineHeight'
        ? [1, 3]
        : key === 'weight'
          ? [100, 900]
          : group === 'breakpoints'
            ? [240, 4096]
            : group === 'motion'
              ? [0, 5000]
              : group === 'typography' || group === 'sizes'
                ? [8, 160]
                : [0, 512];
    return value >= min && value <= max;
  }
  if (group === 'colors') return /^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.test(value);
  if (group === 'shadows')
    return /^(none|(?:-?\d{1,3}px|0) (?:-?\d{1,3}px|0) (?:\d{1,3}px|0) (?:#[\da-f]{3,4}|#[\da-f]{6}|#[\da-f]{8}))$/i.test(
      value,
    );
  return /^[\w ,"'-]{1,120}$/.test(value);
}

export function parseTheme(source: string): PageTheme {
  const program = parseSync(source, {
    babelrc: false,
    configFile: false,
    sourceType: 'module',
    parserOpts: { plugins: ['typescript'] },
  })!.program;
  const statement = program.body[0];
  if (
    statement?.type !== 'ExportDefaultDeclaration' ||
    program.body.length !== 1 ||
    program.directives.length
  )
    return invalid(program.body[1] ?? statement ?? program, 'Expected one default export');
  let object = statement.declaration;
  if (object.type === 'TSSatisfiesExpression') {
    const type = object.typeAnnotation;
    if (
      type.type !== 'TSTypeReference' ||
      type.typeName.type !== 'Identifier' ||
      type.typeName.name !== 'PageTheme' ||
      type.typeParameters
    )
      return invalid(type, 'Expected satisfies PageTheme');
    object = object.expression;
  }
  const result: Record<string, unknown> = {};
  for (const [group, node] of properties(object)) {
    if (group === 'mode') {
      if (node.type !== 'StringLiteral' || !['light', 'dark', 'system'].includes(node.value))
        return invalid(node, 'Unknown mode');
      result.mode = node.value;
      continue;
    }
    if (!Object.hasOwn(schema, group)) return invalid(node, 'Unknown group ' + group);
    const expected = schema[group as keyof typeof schema] as Record<string, unknown>;
    const values: Record<string, unknown> = {};
    for (const [key, item] of properties(node)) {
      if (
        !Object.hasOwn(expected, key) ||
        (item.type !== 'NumericLiteral' && item.type !== 'StringLiteral') ||
        typeof item.value !== typeof expected[key] ||
        !validValue(group, key, item.value)
      )
        return invalid(item, 'Invalid token ' + group + '.' + key);
      values[key] = item.value;
    }
    result[group] = values;
  }
  return result as PageTheme;
}

export async function readThemes(provider: ISourceProvider, page: string): Promise<Layers> {
  const layers: Layers = {};
  for (const [key, file] of [
    ['workspace', workspaceTheme],
    ['page', pageTheme(page)],
  ] as const) {
    if (!(await provider.exists(file))) continue;
    try {
      layers[key] = parseTheme(await provider.readFile(file));
    } catch (cause) {
      const error = cause as Error & { loc?: { line: number; column: number } };
      const message = error.loc
        ? `${error.loc.line}:${error.loc.column + 1}: Invalid theme syntax`
        : error.message;
      (layers.errors ??= []).push(file + ':' + message);
    }
  }
  return layers;
}
