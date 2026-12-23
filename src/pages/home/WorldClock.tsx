import { useEffect, useState } from 'react';
import { Alert, Button, Card, Empty, Flex, Select, Typography } from 'antd';
import { useLocalData } from './storage';

const zones = [
  { label: 'Singapore', value: 'Asia/Singapore' },
  { label: 'London', value: 'Europe/London' },
  { label: 'New York', value: 'America/New_York' },
  { label: 'Tokyo', value: 'Asia/Tokyo' },
  { label: 'Sydney', value: 'Australia/Sydney' },
  { label: 'Los Angeles', value: 'America/Los_Angeles' },
  { label: 'Paris', value: 'Europe/Paris' },
  { label: 'Dubai', value: 'Asia/Dubai' },
  { label: 'Hong Kong', value: 'Asia/Hong_Kong' },
  { label: 'Mumbai', value: 'Asia/Kolkata' },
  { label: 'Seoul', value: 'Asia/Seoul' },
  { label: 'Berlin', value: 'Europe/Berlin' },
];
const defaultZones = ['Asia/Singapore', 'Europe/London', 'America/New_York'];

export default function WorldClock() {
  const [now, setNow] = useState(new Date());
  const [selected, setSelected] = useState<string>();
  const {value: cities, ready, error, update} = useLocalData('world-clock', defaultZones);

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  async function addCity() {
    if (!selected) return;
    if (await update(current => current.includes(selected) ? current : [...current, selected])) {
      setSelected(undefined);
    }
  }

  return <Card title="International clock" className="home-widget">
    {error && <Alert type="error" message={error} showIcon />}
    <div className="clock-list">
      {cities.map(zone => {
        const city = zones.find(item => item.value === zone)?.label ?? zone;
        const time = new Intl.DateTimeFormat('en', {timeZone:zone, hour:'2-digit', minute:'2-digit', hour12:false}).format(now);
        const day = new Intl.DateTimeFormat('en', {timeZone:zone, weekday:'short', month:'short', day:'numeric'}).format(now);
        return <div className="clock-row" key={zone}>
          <div>
            <Typography.Text strong>{city}</Typography.Text>
            <div className="widget-muted">{day}</div>
          </div>
          <div className="clock-value">{time}</div>
          <Button type="text" size="small" aria-label={'Remove ' + city} disabled={!ready}
            onClick={() => void update(current => current.filter(item => item !== zone))}>×</Button>
        </div>;
      })}
      {!cities.length && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Add a city" />}
    </div>
    <Flex gap={8} className="widget-actions">
      <Select aria-label="Select city" placeholder="Add a city" showSearch optionFilterProp="label" value={selected} onChange={setSelected}
        options={zones.filter(zone => !cities.includes(zone.value))} disabled={!ready} className="widget-select" />
      <Button type="primary" disabled={!ready || !selected} onClick={() => void addCity()}>Add</Button>
    </Flex>
  </Card>;
}
