export const aliases: Record<string, { namespace: string; names: string[]; defaultExport?: boolean }> = {
  'react': { namespace: 'React', names: ['Children', 'Component', 'Fragment', 'Profiler', 'PureComponent', 'StrictMode', 'Suspense', 'act', 'cache', 'cloneElement', 'createContext', 'createElement', 'createRef', 'forwardRef', 'isValidElement', 'lazy', 'memo', 'startTransition', 'use', 'useActionState', 'useCallback', 'useContext', 'useDebugValue', 'useDeferredValue', 'useEffect', 'useId', 'useImperativeHandle', 'useInsertionEffect', 'useLayoutEffect', 'useMemo', 'useOptimistic', 'useReducer', 'useRef', 'useState', 'useSyncExternalStore', 'useTransition', 'version'], defaultExport: true },
  'react-dom': { namespace: 'ReactDOM', names: ['createPortal', 'flushSync', 'preconnect', 'prefetchDNS', 'preinit', 'preinitModule', 'preload', 'preloadModule', 'requestFormReset', 'useFormState', 'useFormStatus', 'version'], defaultExport: true },
  'react-dom-client': { namespace: 'ReactDOMClient', names: ['createRoot', 'hydrateRoot'], defaultExport: true },
  'jsx-runtime': { namespace: 'JSX', names: ['Fragment', 'jsx', 'jsxs'] },
  'jsx-dev-runtime': { namespace: 'JSXDev', names: ['Fragment', 'jsxDEV'] },
};


export const coreExports = ['React', 'ReactDOM', 'ReactDOMClient', 'JSX', 'JSXDev', 'Refresh', 'Button'];
