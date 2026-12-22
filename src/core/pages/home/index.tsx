import { Layout, Menu } from 'antd';
import type React from 'react';
import type { PageRoute } from '../../routes';
import { Dashboard } from './Dashboard';
import styles from './style.css';

export default function Home({pages, onNavigate, preview}: {pages: PageRoute[]; onNavigate: (event: React.MouseEvent<HTMLElement>, route: string) => void; preview: boolean}) {
  return <Layout className="home-page">
    <style>{styles}</style>
    <Layout.Header className="home-header">
      <h1>Project Wisp</h1>
      <Menu
        mode="horizontal"
        selectable={false}
        className="home-menu"
        items={[{ key: 'editor', label: <a href="/editor" target="_top">Editor</a> }]}
      />
    </Layout.Header>
    <Layout.Content className="home-content">
      <Dashboard pages={pages} onNavigate={onNavigate} preview={preview} />
    </Layout.Content>
  </Layout>;
}
