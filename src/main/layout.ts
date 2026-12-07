
import { chromeHeight, sidebarWidth, menuWidth, permissionsWidth } from '../shared/browser';
import type { Panel } from '../shared/browser';

export function siteBounds(width: number, height: number, fullscreen: boolean, sidebar: boolean, panel: Panel | null) {
  const x = !fullscreen && sidebar ? sidebarWidth : 0;
  const y = fullscreen ? 0 : chromeHeight;
  const right = fullscreen ? 0 : panel === 'menu' ? menuWidth : panel === 'permissions' ? permissionsWidth : 0;
  return { x, y, width: Math.max(0, width - x - right), height: Math.max(0, height - y) };
}
