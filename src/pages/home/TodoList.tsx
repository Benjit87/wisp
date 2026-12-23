import { useState } from 'react';
import { Alert, Button, Card, Checkbox, Empty, Flex, Input, Progress, Typography } from 'antd';
import { useLocalData } from './storage';

type Task = { id: string; text: string; done: boolean };
const initialTasks: Task[] = [];

export default function TodoList() {
  const [text, setText] = useState('');
  const [editing, setEditing] = useState<string>();
  const [draft, setDraft] = useState('');
  const {value: tasks, ready, error, update} = useLocalData('todo-list', initialTasks);
  const completed = tasks.filter(task => task.done).length;

  async function addTask() {
    const title = text.trim();
    if (!title) return;
    const task = {id:crypto.randomUUID(), text:title, done:false};
    if (await update(current => [...current, task])) setText('');
  }

  async function saveTask(id: string) {
    const title = draft.trim();
    if (!title) return;
    if (await update(current => current.map(task => task.id === id ? {...task, text:title} : task))) setEditing(undefined);
  }

  return <Card title="To-do list" className="home-widget todo-widget"
    extra={<Typography.Text type="secondary">{completed} of {tasks.length} complete</Typography.Text>}>
    {error && <Alert type="error" message={error} showIcon />}
    {tasks.length > 0 && <Progress percent={Math.round(completed / tasks.length * 100)} showInfo={false} size="small" />}
    <form onSubmit={event => {event.preventDefault(); void addTask();}}>
      <Flex gap={8} className="widget-actions">
        <Input aria-label="New task" placeholder="Add a task" value={text} onChange={event => setText(event.target.value)} disabled={!ready}/>
        <Button type="primary" htmlType="submit" disabled={!ready || !text.trim()}>Add task</Button>
      </Flex>
    </form>
    {tasks.length ? <div className="task-list">
      {tasks.map(task => <div key={task.id} className="task-row">
        <Checkbox checked={task.done} aria-label={'Complete ' + task.text} disabled={!ready}
          onChange={event => void update(current => current.map(item => item.id === task.id ? {...item, done:event.target.checked} : item))}/>
        {editing === task.id ? <>
          <Input aria-label="Edit task" value={draft} onChange={event => setDraft(event.target.value)} onPressEnter={() => void saveTask(task.id)} autoFocus />
          <Button type="link" onClick={() => void saveTask(task.id)} disabled={!draft.trim()}>Save</Button>
          <Button type="text" onClick={() => setEditing(undefined)}>Cancel</Button>
        </> : <>
          <Typography.Text delete={task.done} className="task-title" type={task.done ? 'secondary' : undefined}>{task.text}</Typography.Text>
          <Button type="text" size="small" disabled={!ready} onClick={() => {setEditing(task.id); setDraft(task.text);}}>Edit</Button>
          <Button type="text" danger size="small" aria-label={'Delete task ' + task.text} disabled={!ready}
            onClick={() => void update(current => current.filter(item => item.id !== task.id))}>Delete</Button>
        </>}
      </div>)}
    </div> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Your tasks will appear here" />}
  </Card>;
}
