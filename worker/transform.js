import { transformAsync } from '@babel/core';
import typescript from '@babel/plugin-transform-typescript';
import jsx from '@babel/plugin-transform-react-jsx';

// ModuleCompiler wraps CSS in a style module and runs React Refresh on scripts.
export async function transformSource(source, { sourcefile, loader }) {
  if (loader === 'css') return { code: source };

  const plugins = [];
  if (loader === 'ts' || loader === 'tsx') {
    plugins.push([typescript, { isTSX: loader === 'tsx' }]);
  }
  if (loader === 'jsx' || loader === 'tsx') {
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
  return { code: result.code };
}
