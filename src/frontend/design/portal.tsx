import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { Alert, Button, Card, Checkbox, Input, Segmented, Space, Switch, Tabs, Tag } from 'antd';
import {
  type Layers,
  type Mode,
  type Tokens,
  resolveTheme,
  tokenUnit,
  wispTokens,
} from '../../shared/design';
import { contextHeaders, eventsForWorkspace } from '../context';
import { appearance, chooseAppearance, observe, styleChrome } from './appearance';
import { PageProvider, useSystemDark, useWispDark, WispProvider } from './provider';
import './portal.css';

styleChrome();

function Examples() {
  return (
    <Card title="Component preview">
      <Space wrap size="middle">
        <Button type="primary">Primary</Button>
        <Button>Default</Button>
        <Button disabled>Disabled</Button>
        <Input aria-label="Example input" placeholder="Type a sample" style={{ width: 170 }} />
        <Switch aria-label="Example switch" defaultChecked />
        <Checkbox>Remember</Checkbox>
      </Space>
      <Alert
        style={{ marginTop: 18 }}
        type="success"
        showIcon
        title="Preview only. Changes here are temporary."
      />
    </Card>
  );
}

function TokenList({ tokens, layers }: { tokens: Tokens; layers?: Layers }) {
  return (
    <div className="token-grid">
      {Object.entries(tokens).map(([name, group]) => {
        const key = name as keyof Tokens;
        return (
          <Card title={name[0].toUpperCase() + name.slice(1)} key={name}>
            {Object.entries(group).map(([token, value]) => {
              const source = layers?.page?.[key]?.hasOwnProperty(token)
                ? 'Home'
                : layers?.workspace?.[key]?.hasOwnProperty(token)
                  ? 'Workspace'
                  : 'Core';
              return (
                <div key={token} className="token-row">
                  {name === 'colors' && <span className="swatch" style={{ background: String(value) }} />}
                  <span>{token}</span>
                  <code>
                    {String(value)}
                    {typeof value === 'number' && tokenUnit(name, token)}
                  </code>
                  {layers && <small>{source}</small>}
                </div>
              );
            })}
          </Card>
        );
      })}
    </div>
  );
}

function Appearance() {
  const selection = useSyncExternalStore(observe, appearance);
  const dark = useWispDark();
  return (
    <div className="stack">
      <Card title="Appearance">
        <Segmented
          aria-label="Application theme"
          value={selection}
          options={['light', 'dark', 'system'].map((value) => ({
            value,
            label: value[0].toUpperCase() + value.slice(1),
          }))}
          onChange={(value) => chooseAppearance(value as Mode)}
        />
        <p>Applies to Wisp controls in this browser. Editable pages keep their own theme.</p>
      </Card>
      <Examples />
      <TokenList tokens={wispTokens(dark)} />
    </div>
  );
}

interface Reference {
  layers: Layers;
  libraries: string[];
}
function Pages() {
  const [data, setData] = useState<Reference>();
  const [failed, fail] = useState(false);
  const system = useSystemDark();
  useEffect(() => {
    let active: AbortController | undefined;
    async function refresh() {
      active?.abort();
      const { signal } = (active = new AbortController());
      try {
        const response = await fetch('/__design', { headers: contextHeaders, signal });
        if ([401, 403, 409].includes(response.status)) {
          setData(undefined);
          location.replace('/backoffice');
          return;
        }
        if (!response.ok) throw new Error();
        const result = await response.json();
        if (!signal.aborted) {
          setData((previous) =>
            result.layers.errors && previous
              ? { ...result, layers: { ...previous.layers, errors: result.layers.errors } }
              : result,
          );
          fail(false);
        }
      } catch {
        if (!signal.aborted) {
          setData(undefined);
          fail(true);
        }
      }
    }
    const stream = eventsForWorkspace();
    stream.onopen = refresh;
    stream.onmessage = (event) => {
      if (JSON.parse(event.data).type === 'source-changes') void refresh();
    };
    void refresh();
    return () => {
      stream.close();
      active?.abort();
    };
  }, []);
  if (!data)
    return (
      <p role="status">
        {failed ? 'Could not load workspace tokens. Refresh to retry.' : 'Loading workspace tokens…'}
      </p>
    );
  const { tokens, mode, dark } = resolveTheme(data.layers, system);
  return (
    <div className="stack">
      <Card title="Deployed page libraries">
        {data.libraries.map((pkg) => (
          <Tag key={pkg}>{pkg}</Tag>
        ))}
        <p>
          Set workspace tokens in <code>design/theme.ts</code> and Home overrides in{' '}
          <code>home/theme.ts</code>.
        </p>
      </Card>
      <h2>
        Home · {mode === 'system' ? 'System · ' : ''}
        {dark ? 'Dark' : 'Light'}
      </h2>
      {data.layers.errors?.map((message) => <Alert key={message} type="error" title={message} />)}
      <PageProvider layers={data.layers}>
        <Examples />
      </PageProvider>
      <TokenList tokens={tokens} layers={data.layers} />
    </div>
  );
}

function DesignReference() {
  return (
    <Tabs
      items={[
        { key: 'wisp', label: 'Wisp', children: <Appearance /> },
        { key: 'pages', label: 'Pages', children: <Pages /> },
      ]}
    />
  );
}

// Keep native POST targets, validation and server-rendered fallback controls.
const reference = document.getElementById('design-reference');
if (reference)
  createRoot(reference).render(
    <WispProvider>
      <DesignReference />
    </WispProvider>,
  );
for (const field of document.querySelectorAll<HTMLInputElement>('form:not(dialog form) label input')) {
  const mount = document.createElement('span');
  const focused = field === document.activeElement;
  field.replaceWith(mount);
  createRoot(mount).render(
    <WispProvider>
      <Input name={field.name} type={field.type} defaultValue={field.value} autoComplete={field.autocomplete}
        autoFocus={focused || field.autofocus} required={field.required} minLength={field.minLength < 0 ? undefined : field.minLength}
        pattern={field.pattern || undefined} />
    </WispProvider>
  );
}
for (const button of document.querySelectorAll('form:not(dialog form) button')) {
  const mount = document.createElement('span');
  button.replaceWith(mount);
  createRoot(mount).render(
    <WispProvider>
      <Button block htmlType="submit" type={mount.closest('nav') ? 'default' : 'primary'}>
        {button.textContent}
      </Button>
    </WispProvider>,
  );
}
