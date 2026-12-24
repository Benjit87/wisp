declare module '@babel/plugin-transform-typescript' {
  const plugin: import('@babel/core').PluginItem;
  export default plugin;
}

declare module '@babel/plugin-transform-react-jsx' {
  const plugin: import('@babel/core').PluginItem;
  export default plugin;
}

declare module '*/dist/libraries.json' {
  const libraries: import('./shared').LibraryManifest;
  export default libraries;
}
