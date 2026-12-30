export const aliases: Record<string, { namespace: string; names: string[]; defaultExport?: boolean; defaultProperty?: boolean }> = {
  'react': { namespace: 'React', names: ['Children', 'Component', 'Fragment', 'Profiler', 'PureComponent', 'StrictMode', 'Suspense', 'act', 'cache', 'cloneElement', 'createContext', 'createElement', 'createRef', 'forwardRef', 'isValidElement', 'lazy', 'memo', 'startTransition', 'use', 'useActionState', 'useCallback', 'useContext', 'useDebugValue', 'useDeferredValue', 'useEffect', 'useId', 'useImperativeHandle', 'useInsertionEffect', 'useLayoutEffect', 'useMemo', 'useOptimistic', 'useReducer', 'useRef', 'useState', 'useSyncExternalStore', 'useTransition', 'version'], defaultExport: true },
  'react-dom': { namespace: 'ReactDOM', names: ['createPortal', 'flushSync', 'preconnect', 'prefetchDNS', 'preinit', 'preinitModule', 'preload', 'preloadModule', 'requestFormReset', 'useFormState', 'useFormStatus', 'version'], defaultExport: true },
  'react-dom-client': { namespace: 'ReactDOMClient', names: ['createRoot', 'hydrateRoot'], defaultExport: true },
  'jsx-runtime': { namespace: 'JSX', names: ['Fragment', 'jsx', 'jsxs'] },
  'jsx-dev-runtime': { namespace: 'JSXDev', names: ['Fragment', 'jsxDEV'] },
};


export const coreExports = ['usePageTheme', 'React', 'ReactDOM', 'ReactDOMClient', 'JSX', 'JSXDev', 'Refresh', 'Button', 'editorAPI', 'executeEditorTool', 'dispatchEditorToolMessage', 'editorTools'];


export const sharedModules = new Map<string, string>([
  ['react', 'react'],
  ['react-dom', 'react-dom'],
  ['react-dom/client', 'react-dom-client'],
  ['react/jsx-runtime', 'jsx-runtime'],
  ['react/jsx-dev-runtime', 'jsx-dev-runtime'],
  ['@core', 'core'],
]);

export type LibraryManifest = Record<string, {
  id: string;
  namespace: string;
  names: string[];
  defaultExport: boolean;
  defaultProperty: boolean;
}>;

export function configureLibraries(manifest: LibraryManifest) {
  for (const [specifier, library] of Object.entries(manifest)) {
    if (sharedModules.has(specifier)) throw new Error('Library already registered: ' + specifier);
    aliases[library.id] = library;
    sharedModules.set(specifier, library.id);
  }
}
