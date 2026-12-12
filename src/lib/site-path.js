const base = import.meta.env.BASE_URL || '/';

export function sitePath(path = '') {
  return `${base}${String(path).replace(/^\/+/, '')}`;
}

export function archivePath(path = '') {
  const value = String(path);
  const archivePrefix = '/music/saurbfm/';
  const relative = value.startsWith(archivePrefix)
    ? value.slice(archivePrefix.length)
    : value.replace(/^\/+/, '');
  return sitePath(relative);
}
