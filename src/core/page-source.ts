// Core routes are owned by the core build and excluded from editable page sources.
export function isCorePageSource(file: string) {
  return file.split('/')[0] === 'home';
}
