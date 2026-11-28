// Ambient type declarations for Electron desktop builds so TypeScript checks pass in web-only CI environments.
// On desktop, installing `electron` provides the full runtime & official types.
declare module 'electron' {
  export interface BrowserWindowOptions {
    width?: number;
    height?: number;
    minWidth?: number;
    minHeight?: number;
    center?: boolean;
    show?: boolean;
    title?: string;
    backgroundColor?: string;
    webPreferences?: {
      partition?: string;
      preload?: string;
      contextIsolation?: boolean;
      nodeIntegration?: boolean;
      sandbox?: boolean;
      webSecurity?: boolean;
      backgroundThrottling?: boolean;
      additionalArguments?: string[];
    };
  }

  export interface Session {
    setProxy(config: { proxyRules: string; proxyBypassRules?: string }): Promise<void>;
    webRequest: {
      onBeforeSendHeaders(
        listener: (
          details: { requestHeaders: Record<string, string> },
          callback: (response: { requestHeaders: Record<string, string> }) => void,
        ) => void,
      ): void;
    };
    setPermissionRequestHandler(
      handler: (
        webContents: unknown,
        permission: string,
        callback: (permissionGranted: boolean) => void,
      ) => void,
    ): void;
    clearCache(): Promise<void>;
    clearStorageData?(options?: { storages?: string[] }): Promise<void>;
    clearAuthCache?(): Promise<void>;
    clearHostResolverCache?(): Promise<void>;
    preconnect?(options: { url: string; numSockets?: number }): void;
  }

  export const session: {
    fromPartition(partition: string, options?: { cache?: boolean }): Session;
  };

  export class BrowserWindow {
    constructor(options: BrowserWindowOptions);
    loadURL(url: string): Promise<void>;
    show(): void;
    focus(): void;
    close(): void;
    isDestroyed(): boolean;
    isMinimized(): boolean;
    restore(): void;
    on(event: string, listener: (...args: unknown[]) => void): void;
    once(event: string, listener: (...args: unknown[]) => void): void;
    webContents: {
      setUserAgent(ua: string): void;
      setWebRTCIPHandlingPolicy(policy: string): void;
      setWindowOpenHandler(
        handler: (details: { url: string }) => { action: 'allow' | 'deny' },
      ): void;
      sendInputEvent(event: {
        type: 'keyDown' | 'keyUp' | 'char';
        keyCode: string;
      }): void;
      on(
        event: 'will-navigate',
        listener: (event: { preventDefault(): void }, url: string) => void,
      ): void;
      on(
        event: 'login',
        listener: (
          event: { preventDefault(): void },
          request: unknown,
          authInfo: { isProxy?: boolean; host?: string; port?: number },
          callback: (username?: string, password?: string) => void,
        ) => void,
      ): void;
      on(event: string, listener: (...args: unknown[]) => void): void;
    };
  }

  export const app: {
    whenReady(): Promise<void>;
    on(event: string, listener: (...args: unknown[]) => void): void;
    quit(): void;
    getPath(name: string): string;
    setAppUserModelId(id: string): void;
    requestSingleInstanceLock(): boolean;
  };

  export const dialog: {
    showErrorBox(title: string, content: string): void;
  };

  export const screen: {
    getPrimaryDisplay(): { workAreaSize: { width: number; height: number } };
  };

  export const ipcMain: {
    handle(channel: string, listener: (event: unknown, ...args: unknown[]) => unknown): void;
  };

  export const contextBridge: {
    exposeInMainWorld(apiKey: string, api: Record<string, unknown>): void;
  };

  export const ipcRenderer: {
    invoke(channel: string, ...args: unknown[]): Promise<unknown>;
  };

  export const webFrame: {
    executeJavaScript(code: string): Promise<unknown>;
  };
}
