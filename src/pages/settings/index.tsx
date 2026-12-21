import { useState } from 'react';

export default function Settings() {
  const [name, setName] = useState('');
  return <section>
    <h1>Settings</h1>
    <label>Name <input value={name} onChange={event => setName(event.target.value)} /></label>
  </section>;
}
