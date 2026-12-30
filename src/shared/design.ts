export type Mode = 'system' | 'light' | 'dark';
export const workspaceTheme = 'design/theme.ts';
export const pageTheme = (page: string) => page + '/theme.ts';

export function defaults(dark: boolean) {
  return {
    colors: dark
      ? {
          primary: '#80b7ff',
          background: '#121820',
          surface: '#1b2330',
          text: '#e7effa',
          muted: '#b0bfd3',
          border: '#39465a',
        }
      : {
          primary: '#235cb4',
          background: '#f6f8fc',
          surface: '#ffffff',
          text: '#182337',
          muted: '#54647a',
          border: '#d8e0ed',
        },
    typography: { family: 'system-ui, sans-serif', size: 15, heading: 30, weight: 600, lineHeight: 1.5 },
    spacing: { small: 8, medium: 16, large: 24 },
    radius: { small: 6, medium: 10, large: 16 },
    shadows: { card: dark ? '0 4px 18px #0003' : '0 4px 18px #1935540d' },
    breakpoints: { mobile: 480, tablet: 768, desktop: 1024 },
    motion: { fast: 120, normal: 200 },
    sizes: { small: 28, medium: 36, large: 44 },
  };
}

export type Tokens = ReturnType<typeof defaults>;
export type PageTheme = { mode?: Mode } & { [K in keyof Tokens]?: Partial<Tokens[K]> };
export type Layers = { workspace?: PageTheme; page?: PageTheme; errors?: string[] };

export function resolveTheme({ workspace, page }: Layers, systemDark: boolean) {
  const mode = page?.mode ?? workspace?.mode ?? 'system';
  const dark = mode === 'system' ? systemDark : mode === 'dark';
  const tokens = defaults(dark);
  for (const key of Object.keys(tokens) as (keyof Tokens)[])
    Object.assign(tokens[key], workspace?.[key], page?.[key]);
  return { mode, dark, tokens };
}

export function wispTokens(dark: boolean): Tokens {
  return {
    ...defaults(dark),
    colors: dark
      ? {
          primary: '#62d7a4',
          background: '#101916',
          surface: '#192620',
          text: '#ecf6f0',
          muted: '#abc1b6',
          border: '#354b41',
        }
      : {
          primary: '#177353',
          background: '#f5f8f6',
          surface: '#ffffff',
          text: '#172f29',
          muted: '#50685f',
          border: '#d5e4db',
        },
  };
}

export function tokenUnit(group: string, name: string) {
  if (group === 'motion') return 'ms';
  if (group === 'typography' && ['weight', 'lineHeight'].includes(name)) return '';
  return 'px';
}

export function variables(tokens: Tokens, prefix = '--wisp-page-') {
  const values: Record<string, string> = {};
  for (const [group, entries] of Object.entries(tokens)) {
    for (const [key, value] of Object.entries(entries)) {
      const name = key.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase());
      values[prefix + group + '-' + name] =
        typeof value === 'number' ? value + tokenUnit(group, key) : String(value);
    }
  }
  return values;
}

// Generate Monaco declarations from the same keys used for validation.
export function themeTypes() {
  const groups = Object.entries(defaults(false)).map(
    ([group, entries]) =>
      group +
      ':{' +
      Object.entries(entries)
        .map(([key, value]) => key + ':' + typeof value)
        .join(';') +
      '}',
  );
  return `interface PageTokens { ${groups.join(';')} }
type PageTheme = {mode?:'system'|'light'|'dark'} & {[K in keyof PageTokens]?:Partial<PageTokens[K]>};
declare module "@core" { export function usePageTheme(): PageTokens; }`;
}
