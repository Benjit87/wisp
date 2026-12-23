import { Button, Typography } from 'antd';
import WorldClock from './WorldClock';
import Calendar from './Calendar';
import TodoList from './TodoList';
import './style.css';

export default function Home() {
  const now = new Date();
  const hour = now.getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const date = new Intl.DateTimeFormat(undefined, {weekday:'long', month:'long', day:'numeric'}).format(now);

  return <div className="personal-home">
    <header className="personal-header">
      <div className="personal-header-inner">
        <Typography.Text strong className="personal-brand">My Home</Typography.Text>
        <Button href="/editor" target="_top">Editor</Button>
      </div>
    </header>
    <main className="personal-content">
      <div className="personal-greeting">
        <Typography.Title level={1}>{greeting}</Typography.Title>
        <Typography.Text type="secondary">{date}</Typography.Text>
      </div>
      <div className="personal-grid">
        <WorldClock />
        <Calendar />
        <TodoList />
      </div>
    </main>
  </div>;
}
