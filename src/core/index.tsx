import Refresh from './refresh';
import React from 'react';
import * as ReactDOM from 'react-dom';
import * as ReactDOMClient from 'react-dom/client';
import * as JSX from 'react/jsx-runtime';
import * as JSXDev from 'react/jsx-dev-runtime';
import { App } from './router';
import { createRoot } from 'react-dom/client';

export { React, ReactDOM, ReactDOMClient, JSX, JSXDev, Refresh };
export const Button = (props: React.ComponentProps<'button'>) => <button {...props} />;

createRoot(document.getElementById('root')!).render(<App />);
