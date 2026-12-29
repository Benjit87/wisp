import { openDatabase } from '../src/backend/database/store';
import { addUser } from '../src/backend/users/user';

const db = openDatabase();
try {
  await addUser(db, process.argv[2] ?? '', process.env.WISP_PASSWORD ?? '');
  console.log('Account created');
} finally {
  db.close();
}
