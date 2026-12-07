
export const engines = {
  zovik: { name: 'ZOVIK Search', url: 'http://127.0.0.1:8742/search', query: 'q' },
  google: { name: 'Google', url: 'https://www.google.com/search', query: 'q' },
  bing: { name: 'Bing', url: 'https://www.bing.com/search', query: 'q' },
  duckduckgo: { name: 'DuckDuckGo', url: 'https://duckduckgo.com/', query: 'q' },
  brave: { name: 'Brave Search', url: 'https://search.brave.com/search', query: 'q' },
} as const;

export const sitePermissions = ['notifications', 'geolocation'] as const;
export type Engine = keyof typeof engines;
export type SitePermission = typeof sitePermissions[number];
export type PermissionChoice = 'default' | 'allow' | 'block';
export type Theme = 'dark' | 'light';
export type Panel = 'menu' | 'settings' | 'permissions';
export const chromeHeight = 94;
export const sidebarWidth = 212;
export const menuWidth = 282;
export const permissionsWidth = 310;

export interface Shortcut {
  name: string;
  url: string;
}

export interface Preferences {
  theme: Theme;
  engine: Engine;
  sidebar: boolean;
  shortcuts: Shortcut[];
}

export interface NavigationError {
  title: string;
  message: string;
  code: string;
  retry: boolean;
}

export interface TabState {
  id: number;
  url: string;
  title: string;
  favicon: string;
  loading: boolean;
  error: NavigationError | null;
  canBack: boolean;
  canForward: boolean;
}

export interface BrowserState {
  tabs: TabState[];
  activeId: number;
  privateMode: boolean;
  hasPrivateWorkspace: boolean;
  canReopen: boolean;
  fullscreen: boolean;
  maximized: boolean;
  panel: Panel | null;
  preferences: Preferences;
  permissionOrigin: string;
  permissions: Record<SitePermission, PermissionChoice>;
}

export type Command =
  | ['new' | 'close' | 'duplicate' | 'activate', number]
  | ['navigate', string]
  | ['reload' | 'stop' | 'back' | 'forward' | 'home' | 'reopen' | 'private' | 'normal' |
     'minimize' | 'maximize' | 'closeWindow' | 'fullscreen' | 'sidebar']
  | ['panel', Panel | null]
  | ['theme', Theme]
  | ['engine', Engine]
  | ['shortcutSave', number, string, string]
  | ['shortcutRemove', number]
  | ['permission', string, SitePermission, PermissionChoice];

export interface BrowserBridge {
  navigate(address: string): Promise<void>;
  reload(): Promise<void>;
  command(...command: Command): Promise<void>;
  state(): Promise<BrowserState>;
  subscribe(listener: (state: BrowserState) => void): () => void;
  onAddressFocus(listener: () => void): () => void;
}
