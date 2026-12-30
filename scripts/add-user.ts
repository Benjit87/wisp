import { openDatabase } from '../src/backend/database/store';
import { addUser, recover } from '../src/backend/users/user';

const db = openDatabase();
try {
  const name = process.argv[2] ?? '';
  const password = process.env.WISP_PASSWORD ?? '';
  switch (process.env.npm_lifecycle_event) {
    case 'user:reset':
      await recover(db, name, password);
      console.log('Password reset');
      break;
    case 'user:promote':
      await recover(db, name);
      console.log('Superuser access granted');
      break;
    default:
      await addUser(db, name, password);
      console.log('Account created');
  }
} finally {
  db.close();
}
