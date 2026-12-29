export const HOME_PAGE = 'home';
export const HOME_ENTRY = 'home/index.tsx';

export function isHomeSource(file: string) {
  return typeof file === 'string' && file.startsWith(HOME_PAGE + '/');
}

export function assertHomeFile(file: string, operation: 'write' | 'delete' | 'rename') {
  if (!isHomeSource(file) || file.includes('\\') || file.includes('\0') || file.split('/').some(part => !part || part === '.' || part === '..')) {
    throw new Error('Only files within home/ can be edited');
  }
  if (operation !== 'write' && file === HOME_ENTRY) throw new Error('The Home entry cannot be deleted or renamed');
}
