/** Loads /themes/<name>/theme.css once and resolves when it is applied (or after a timeout). */
export function applyTheme(name: string | undefined): Promise<void> {
  void applyThemeIcon(name);
  if (!name) return Promise.resolve();
  const id = `theme-${name}`;
  if (document.getElementById(id)) return Promise.resolve();
  return new Promise((resolve) => {
    const link = document.createElement('link');
    link.id = id;
    link.rel = 'stylesheet';
    link.href = `/themes/${encodeURIComponent(name)}/theme.css`;
    const done = () => resolve();
    link.onload = done;
    link.onerror = done;
    setTimeout(done, 3000);
    document.head.appendChild(link);
  });
}

let iconRequest = 0;
/** Optional theme-local favicon; called only after the survey definition is available. */
export async function applyThemeIcon(name: string | undefined): Promise<void> {
  const request = ++iconRequest;
  document.getElementById('theme-favicon')?.remove();
  if (!name) return;
  const href = `/themes/${encodeURIComponent(name)}/favicon.svg?v=1`;
  try {
    const response = await fetch(href, { credentials: 'same-origin' });
    if (!response.ok || !response.headers.get('content-type')?.startsWith('image/') || request !== iconRequest) return;
    const icon = document.createElement('link');
    icon.id = 'theme-favicon';
    icon.rel = 'icon';
    icon.type = 'image/svg+xml';
    icon.href = href;
    document.head.appendChild(icon);
  } catch { /* An absent/offline theme icon retains the neutral fallback. */ }
}
