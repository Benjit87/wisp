import { transformAsync, type PluginItem } from '@babel/core';
import typescript from '@babel/plugin-transform-typescript';
import jsx from '@babel/plugin-transform-react-jsx';

export async function transformScript(source: string, sourcefile: string) {
  const plugins: PluginItem[] = [];
  if (/\.tsx?$/.test(sourcefile)) {
    plugins.push([typescript, { isTSX: sourcefile.endsWith('.tsx') }]);
  }
  if (/\.[jt]sx$/.test(sourcefile)) {
    plugins.push([jsx, { runtime: 'automatic' }]);
  }
  const result = await transformAsync(source, {
    filename: sourcefile,
    sourceType: 'module',
    configFile: false,
    babelrc: false,
    sourceMaps: 'inline',
    plugins,
  });
  if (result?.code == null) throw new Error('Missing transform output for ' + sourcefile);
  return result.code;
}
