import { useState } from 'react';
import { Alert, Badge, Button, Calendar as AntCalendar, Card, Flex, Input, Typography } from 'antd';
import { localDate, useLocalData } from './storage';

type PersonalEvent = { id: string; date: string; title: string; time: string };
const initialEvents: PersonalEvent[] = [];

export default function Calendar() {
  const [date, setDate] = useState(localDate());
  const [title, setTitle] = useState('');
  const [time, setTime] = useState('');
  const {value: events, ready, error, update} = useLocalData('calendar-events', initialEvents);
  const currentEvents = events.filter(event => event.date === date).sort((a,b) => a.time.localeCompare(b.time));

  async function addEvent() {
    const text = title.trim();
    if (!text) return;
    const event = {id:crypto.randomUUID(), date, title:text, time};
    if (await update(current => [...current, event])) {
      setTitle('');
      setTime('');
    }
  }

  return <Card title="Calendar" className="home-widget calendar-widget">
    {error && <Alert type="error" message={error} showIcon />}
    <AntCalendar fullscreen={false} onSelect={value => setDate(value.format('YYYY-MM-DD'))}
      cellRender={(value, info) => info.type === 'date' && events.some(event => event.date === value.format('YYYY-MM-DD'))
        ? <Badge status="processing" /> : null} />
    <div className="calendar-events">
      <Typography.Text strong>{new Intl.DateTimeFormat(undefined, {weekday:'long', month:'long', day:'numeric'}).format(new Date(date + 'T12:00:00'))}</Typography.Text>
      {currentEvents.length ? currentEvents.map(event => <Flex key={event.id} justify="space-between" align="center" className="event-row">
        <div>
          <Typography.Text strong>{event.title}</Typography.Text>
          <div className="widget-muted">{event.time || 'All day'}</div>
        </div>
        <Button type="text" danger size="small" aria-label={'Delete event ' + event.title} disabled={!ready}
          onClick={() => void update(current => current.filter(item => item.id !== event.id))}>Delete</Button>
      </Flex>) : <Typography.Paragraph type="secondary" className="empty-events">No events for this day.</Typography.Paragraph>}
      <form onSubmit={event => { event.preventDefault(); void addEvent(); }}>
        <Flex wrap gap={8}>
          <Input aria-label="Event title" placeholder="New event" value={title} onChange={event => setTitle(event.target.value)} disabled={!ready} className="widget-select"/>
          <Input aria-label="Event time" type="time" value={time} onChange={event => setTime(event.target.value)} disabled={!ready} style={{width:110}}/>
          <Button type="primary" htmlType="submit" disabled={!ready || !title.trim()}>Add</Button>
        </Flex>
      </form>
    </div>
  </Card>;
}
