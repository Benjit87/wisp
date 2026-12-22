import { useState } from 'react';
import { Button } from '@core';
import { CounterLabel } from './CounterLabel';
import './style.css';

export default function Home() {
  const [count, setCount] = useState(0);
  return <section className="home-page">
    <h1>Homke</h1>
    <CounterLabel count={count} />
    <Button onClick={() => setCount(value => value + 1)}>Increment</Button>
  </section>;
}
