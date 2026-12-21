declare module 'react-refresh/runtime' {
  const Refresh: {
    injectIntoGlobalHook(window: Window): void;
    register(type: unknown, id: string): void;
    createSignatureFunctionForTransform(): (...args: unknown[]) => unknown;
    isLikelyComponentType(type: unknown): boolean;
    getFamilyByType(type: unknown): unknown;
    performReactRefresh(): unknown;
  };
  export default Refresh;
}
declare module 'react-refresh/babel' {
  const plugin: import('@babel/core').PluginItem;
  export default plugin;
}
