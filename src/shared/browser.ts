export interface BrowserState {
  url: string;
  loading: boolean;
  error: string;
}

export interface BrowserBridge {
  navigate(address: string): Promise<void>;
  reload(): Promise<void>;
  state(): Promise<BrowserState>;
  subscribe(listener: (state: BrowserState) => void): () => void;
}

