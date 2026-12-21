
export const engines = {
  branded: { name: 'ZOVIK Search (API)', url: '', query: 'q' },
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
export type Panel = 'menu' | 'settings' | 'permissions' | 'performance' | 'library' | 'extensions' | 'downloads' | 'shield' | 'tor';
export const chromeHeight = 94;
export const torToolbarHeight = 58;
export const maxTorTabs = 4;
export const sidebarWidth = 212;
export const menuWidth = 282;
export const permissionsWidth = 310;

export interface Shortcut {
  name: string;
  url: string;
}

export type PerformanceProfile = 'balanced' | 'memory' | 'high';
export interface PerformanceSettings {
  profile: PerformanceProfile;
  inactiveMinutes: number;
  cacheMiB: number;
  exclusions: string[];
}

export interface SearchHealth {
  state: 'disabled' | 'offline' | 'external';
  documents?: number;
  storageBytes?: number;
  crawler?: string;
}

export interface PerformanceMetrics {
  workingSetMiB: number;
  cpuPercent: number;
  freeMiB: number;
  totalMiB: number;
  battery: boolean;
  liveTabs: number;
  suspendedTabs: number;
  cacheBytes: number;
  search: SearchHealth;
}

export type Protection = 'standard' | 'enhanced' | 'maximum';

export interface Preferences {
  protection: Protection;
  performance: PerformanceSettings;
  searchOrigin: string;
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

export const maxSearchPage = 9;
export const maxSearchQuery = 600;

export interface SearchResult {
  title: string;
  url: string;
  description: string;
  icon?: string;
}

export interface SearchPage {
  results: SearchResult[];
  more: boolean;
  corrected?: string;
}

export interface SearchProviderInfo {
  id: 'brave';
  suggestions: boolean;
}

export interface TabState {
  pinned?: boolean;
  group?: string;
  searchQuery?: string;
  suspended: boolean;
  id: number;
  url: string;
  title: string;
  favicon: string;
  loading: boolean;
  error: NavigationError | null;
  canBack: boolean;
  canForward: boolean;
}

export interface BrowserLibrary {
  visits: { id: number; url: string; title: string; visited: number }[];
  searches: { id: number; query: string; visited: number }[];
  bookmarks: { id: number; url: string; title: string; folderId: number | null }[];
  folders: { id: number; name: string }[];
}

export type ScanState = 'unscanned' | 'scanning' | 'no-threat-reported' | 'blocked' | 'timeout' | 'unavailable' | 'failed';

export interface DownloadRecord {
  id: string;
  name: string;
  source: string;
  state: 'downloading' | 'paused' | 'interrupted' | 'quarantined' | 'cancelled' | 'failed';
  scan: ScanState;
  risky: boolean;
  received: number;
  total: number;
  speed: number;
  canResume: boolean;
  started: number;
  hash: string | null;
}

export interface ShieldState {
  siteOrigin?: string;
  connection: 'https' | 'http' | 'blocked' | 'none';
  certificate?: { issuer: string; expires: number; verification: string };
  events: { time: number; message: string }[];
  scanner: 'available' | 'unavailable';
}

export interface TorStatus {
  phase: 'idle' | 'starting' | 'bootstrapping' | 'connected' | 'stopping' | 'failed';
  progress: number;
  navigationEnabled: boolean;
  message?: string;
}

export interface UpdateState {
  version: string;
  phase: 'disabled' | 'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'ready' | 'failed';
  next?: string;
  progress?: number;
}

export interface LocalProfile { id:string; name:string; avatar:string; archived:boolean }
export interface BrowserState {
  profiles?: { current:string; rows:LocalProfile[]; registration:boolean };
  logins?: { origin:string; accounts:string[] };
  updates?: UpdateState;
  torAvailable: boolean;
  personalTor?: boolean;
  tor: TorStatus | null;
  torTabs: { id: number; title: string }[];
  torActiveId: number;
  torPage: { url: string; title: string; loading: boolean; canBack: boolean; canForward: boolean; error: string } | null;
  downloads: DownloadRecord[] | null;
  shield: ShieldState | null;
  library: BrowserLibrary | null;
  dataAvailable: boolean;
  extensions: { key: string; name: string; enabled: boolean; loaded: boolean; error?: string }[] | null;
  recentSites: Shortcut[];
  searchProvider: SearchProviderInfo | null;
  performanceMetrics: PerformanceMetrics | null;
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
  | ['profileSave',string,string,string]
  | ['profileSwitch' | 'profileArchive', string]
  | ['defaultApps']
  | ['loginSave',string,string,string]
  | ['loginForget' | 'loginFill',string,string]
  | ['new' | 'close' | 'duplicate' | 'activate', number]
  | ['moveTab', number, number]
  | ['groupTab', number, string]
  | ['navigate' | 'torNavigate' | 'brandedSearch' | 'directGoogleSearch', string]
  | ['torActivate' | 'torClose', number]
  | ['checkUpdates' | 'downloadUpdate' | 'installUpdate']
  | ['torNew' | 'torBack' | 'torForward' | 'torReload' | 'torStop']
  | ['reload' | 'stop' | 'back' | 'forward' | 'home' | 'reopen' | 'private' | 'normal' | 'newWindow' |
     'minimize' | 'maximize' | 'closeWindow' | 'fullscreen' | 'sidebar']
  | ['suspend' | 'suggestionRows' | 'pinTab' | 'bookmarkActive' | 'removeBookmark' | 'removeFolder' | 'removeVisit' | 'removeSearch', number]
  | ['newFolder', string]
  | ['moveBookmark', bookmarkId: number, folderId: number]
  | ['clearHistory' | 'installExtension' | 'endSession' | 'clearSiteData' | 'clearProfileSiteData' | 'torConnect' | 'torDisconnect' | 'torEmergency']
  | ['pauseDownload' | 'resumeDownload' | 'cancelDownload' | 'scanDownload' | 'exportDownload' | 'discardDownload', string]
  | ['enableExtension' | 'disableExtension' | 'removeExtension' | 'reloadExtension', string]
  | ['performanceSample' | 'clearCache']
  | ['performanceProfile', PerformanceProfile]
  | ['inactiveMinutes' | 'cacheMiB', number]
  | ['excludeHost' | 'includeHost' | 'searchOrigin', string]
  | ['panel', Panel | null]
  | ['theme', Theme]
  | ['protection', Protection]
  | ['engine', Engine]
  | ['shortcutSave', number, string, string]
  | ['shortcutRemove', number]
  | ['permission', string, SitePermission, PermissionChoice];

export interface BrowserBridge {
  search(tabId: number, query: string, page: number): Promise<SearchPage>;
  suggest(tabId: number, query: string): Promise<string[]>;
  navigate(address: string): Promise<void>;
  reload(): Promise<void>;
  command(...command: Command): Promise<void>;
  state(): Promise<BrowserState>;
  subscribe(listener: (state: BrowserState) => void): () => void;
  onAddressFocus(listener: () => void): () => void;
}
