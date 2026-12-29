import { SnapshotSourceProvider } from './snapshot';
import { snapshot, type DB } from '../database/store';

export class DatabaseSourceProvider extends SnapshotSourceProvider {
  readonly revision: string;
  constructor(db: DB, workspace: string) {
    const current = snapshot(db, workspace);
    super(current.files);
    this.revision = current.revision;
  }
}
