import { Button, Card, Checkbox, ConfigProvider, Input, Typography } from 'antd';
import { useEffect, useState } from 'react';
import './style.css';

const scope = document.documentElement.dataset.storageScope;
const homeKey = scope ? 'wisp.home.' + scope : 'wisp.home';
const colors = { Red: '#b71c1c', Blue: '#1856b4', Green: '#087452' };
type Theme = keyof typeof colors;
type Task = { id: string; title: string; done: boolean };

function TodoList() {
  const [tasks, setTasks] = useState<Task[]>(() => JSON.parse(localStorage.getItem(homeKey + '.tasks') ?? '[]'));
  const [title, setTitle] = useState('');
  useEffect(() => {
    localStorage.setItem(homeKey + '.tasks', JSON.stringify(tasks));
  }, [tasks]);

  return <Card title="To-do list" extra={<span className="home-muted">{tasks.filter(task => !task.done).length} left</span>}>
    <form className="task-form" onSubmit={event => {
      event.preventDefault();
      if (!title.trim()) return;
      setTasks([...tasks, { id: crypto.randomUUID(), title: title.trim(), done: false }]);
      setTitle('');
    }}>
      <Input aria-label="New task" placeholder="Add a task" value={title} onChange={event => setTitle(event.target.value)} />
      <Button type="primary" htmlType="submit" disabled={!title.trim()}>Add</Button>
    </form>
    {tasks.length === 0 && <p className="empty-tasks">No tasks yet</p>}
    {tasks.map(task => <div className="task-row" key={task.id}>
      <Checkbox checked={task.done} onChange={() => setTasks(tasks.map(item => item.id === task.id ? {...item, done: !item.done} : item))}>
        {task.done ? <s>{task.title}</s> : task.title}
      </Checkbox>
      <Button type="text" aria-label={'Delete ' + task.title} onClick={() => setTasks(tasks.filter(item => item.id !== task.id))}>×</Button>
    </div>)}
  </Card>;
}

const clocks = [
  { city: 'Singapore', zone: 'Asia/Singapore' },
  { city: 'New York', zone: 'America/New_York' },
].map(({city, zone}) => ({
  city,
  time: new Intl.DateTimeFormat('en-US', {timeZone: zone, hour: 'numeric', minute: '2-digit', second: '2-digit'}),
  date: new Intl.DateTimeFormat('en-US', {timeZone: zone, weekday: 'short', month: 'short', day: 'numeric', timeZoneName: 'short'}),
}));

function WorldClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);
  return <Card title="World clock">
    {clocks.map(clock => <div className="clock-row" key={clock.city}>
      <div><strong>{clock.city}</strong><div className="home-muted">{clock.date.format(now)}</div></div>
      <time>{clock.time.format(now)}</time>
    </div>)}
  </Card>;
}

const sales = [['Jan', 3200], ['Feb', 4800], ['Mar', 3900], ['Apr', 6100], ['May', 5200], ['Jun', 7400]] as const;

function SalesChart({ color }: { color: string }) {
  return <Card title="Sales" extra={<span className="home-muted">Sample data · USD</span>}>
    <div className="sales-chart">
      {sales.map(([month, value]) => <div className="sales-column" key={month}>
        <span>${value / 1000}k</span>
        <div className="sales-bar" style={{backgroundColor: color, height: value / 80 + '%'}} />
        <span className="home-muted">{month}</span>
      </div>)}
    </div>
  </Card>;
}

export default function Home() {
  const [theme, setTheme] = useState<Theme>(() => {
    const saved = localStorage.getItem(homeKey + '.theme');
    return saved === 'Blue' || saved === 'Green' ? saved : 'Red';
  });
  return <ConfigProvider theme={{ token: { colorPrimary: colors[theme] } }}>
    <main className="personal-home" style={{color: colors[theme]}}>
      <div className="theme-picker" role="group" aria-label="Color theme">
        {(Object.keys(colors) as Theme[]).map(name => <button key={name} type="button" aria-label={name} title={name}
          aria-pressed={name === theme} style={{backgroundColor: colors[name]}} onClick={() => {
            setTheme(name);
            localStorage.setItem(homeKey + '.theme', name);
          }} />)}
      </div>
      <header>
        <Typography.Title>{scope ? 'Wisp Home' : 'Wisp Personal Sandbox'}</Typography.Title>
        <Typography.Paragraph>
          {scope ? 'Edits to this page are saved in your workspace. Widget settings stay in this browser.' : 'Each browser stores your data locally.'} Use the Editor to customize this page or build your own widgets.
        </Typography.Paragraph>
        {!scope && <>
          <Button href="/editor" target="_top">Open Editor</Button>
          <Button href="/chat" target="_top" style={{ marginInlineStart: 8 }}>Chat</Button>
        </>}
      </header>
      <div className="home-cards">
        <TodoList />
        <WorldClock />
        <SalesChart color={colors[theme]} />
      </div>
    </main>
  </ConfigProvider>;
}
