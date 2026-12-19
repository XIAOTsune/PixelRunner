interface UxpTextFile {
  name: string;
  nativePath?: string;
  read(options?: { format: string }): Promise<string>;
  write(text: string, options?: { format: string }): Promise<void>;
}

interface PostFxRenderer {
  canRender(width: number, height: number): boolean;
  renderImage(image: object, params: object, options?: object): object;
  reset(): void;
}

interface Window {
  PixelRunnerModules?: {
    ui?: { logToWorkspace(message: string, level: string): void };
    updater?: { handleProgressEvent(payload: unknown): void };
    state?: { STORAGE_KEYS: { WORKSPACE_BACKUP: string }, state: Record<string, unknown> };
    runtime?: object;
    glowGpuCapabilities?: { getReport(): { maxTextureSize?: number } };
    postFxWebglRenderer?: PostFxRenderer & { getRenderer(): PostFxRenderer };
  };
  uxpHost?: { postMessage(message: import("./contracts.js").BridgeRequest): void };
  uxp?: { storage?: {
    formats?: { utf8: string };
    localFileSystem?: {
      getFileForSaving(name: string): Promise<UxpTextFile | null>;
      getFileForOpening(): Promise<UxpTextFile | UxpTextFile[] | null>;
    };
  } };
  showSaveFilePicker?(options: object): Promise<FileSystemFileHandle>;
  showOpenFilePicker?(options: object): Promise<FileSystemFileHandle[]>;
  showDirectoryPicker?(): Promise<FileSystemDirectoryHandle>;
}
