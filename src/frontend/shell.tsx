import Refresh from './runtime/refresh';
import React from 'react';
import * as ReactDOM from 'react-dom';
import * as ReactDOMClient from 'react-dom/client';
import * as JSX from 'react/jsx-runtime';
import * as JSXDev from 'react/jsx-dev-runtime';
import { App } from './router/router';
import { registerWebMCP } from './webmcp/service';
import { createRoot } from 'react-dom/client';

export { React, ReactDOM, ReactDOMClient, JSX, JSXDev, Refresh };
export { editorAPI } from './editor/editor-api';
export { executeEditorTool, dispatchEditorToolMessage, editorTools } from './editor/editor-tools';
export { usePageTheme } from './design/provider';
export { Button } from './components/button';

createRoot(document.getElementById('root')!).render(<App />);

void registerWebMCP().catch(console.error);
