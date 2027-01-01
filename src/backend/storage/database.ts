import { SnapshotSourceProvider } from './snapshot';
import { snapshot, type DB } from '../database/store';

export class PageSourceReader extends SnapshotSourceProvider {
  readonly revision: string;
  constructor(db: DB, pageId: string) {
    const current = snapshot(db, pageId);
    super(current.files);
    this.revision = current.revision;
  }
}
