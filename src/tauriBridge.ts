// Tauri (Rust) backend bridge — exposes the exact same `window.moonweel` API as electron/preload.ts,
// so every React component works unchanged on both the Electron (v3) and Rust/Tauri (v4) builds.
import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { getCurrentWebview } from '@tauri-apps/api/webview';

export const isTauri = (): boolean => typeof window !== 'undefined' && Boolean((window as any).__TAURI_INTERNALS__);

const call = (channel: string, ...args: unknown[]) =>
  invoke<any>('ipc', { channel, args: args.map((a) => (a === undefined ? null : a)) });

/** Subscribe to a backend event; returns a synchronous unsubscribe like ipcRenderer.removeListener. */
function on(channel: string, cb: (data: any) => void): () => void {
  let un: UnlistenFn | null = null;
  let disposed = false;
  listen<any>(channel, (ev) => cb(ev.payload))
    .then((fn) => {
      if (disposed) fn();
      else un = fn;
    })
    .catch(() => {});
  return () => {
    disposed = true;
    if (un) {
      un();
      un = null;
    }
  };
}

// ---------- Native file drag & drop ----------
// WebView2 + Tauri deliver OS file drops with real disk paths through the webview event, not the DOM.
// We re-dispatch them as DOM drag events so existing React onDrop handlers keep working, and remember
// File -> path so getPathForFile() returns the real path (exactly like Electron's webUtils).
const filePaths = new WeakMap<File, string>();

function elementAt(pos: { x: number; y: number }): Element {
  const dpr = window.devicePixelRatio || 1;
  return document.elementFromPoint(pos.x / dpr, pos.y / dpr) || document.body;
}

function makeTransfer(paths: string[]): DataTransfer {
  const dt = new DataTransfer();
  for (const p of paths) {
    const name = p.split(/[\\/]/).pop() || 'file';
    const f = new File([], name);
    filePaths.set(f, p);
    try {
      dt.items.add(f);
    } catch {}
  }
  return dt;
}

function installDragDrop() {
  let lastTarget: Element | null = null;
  let lastPaths: string[] = [];
  const fire = (type: string, target: Element, paths: string[]) => {
    const ev = new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: makeTransfer(paths) });
    target.dispatchEvent(ev);
  };
  getCurrentWebview()
    .onDragDropEvent((event) => {
      const p = event.payload as any;
      if (p.type === 'enter') {
        lastPaths = p.paths || [];
        lastTarget = elementAt(p.position);
        fire('dragenter', lastTarget, lastPaths);
        fire('dragover', lastTarget, lastPaths);
      } else if (p.type === 'over') {
        const t = elementAt(p.position);
        if (t !== lastTarget) {
          if (lastTarget) fire('dragleave', lastTarget, lastPaths);
          fire('dragenter', t, lastPaths);
          lastTarget = t;
        }
        fire('dragover', t, lastPaths);
      } else if (p.type === 'drop') {
        const t = elementAt(p.position);
        fire('drop', t, p.paths || lastPaths);
        lastTarget = null;
        lastPaths = [];
      } else {
        if (lastTarget) fire('dragleave', lastTarget, lastPaths);
        lastTarget = null;
        lastPaths = [];
      }
    })
    .catch(() => {});
}

// ---------- Frameless title bar dragging (.titlebar-drag / .titlebar-no-drag) ----------
function installTitlebarDrag() {
  const interactive = 'button, a, input, select, textarea, [role="button"], .titlebar-no-drag';
  window.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    const el = e.target as Element | null;
    if (!el || !el.closest) return;
    if (el.closest(interactive)) return;
    if (!el.closest('.titlebar-drag')) return;
    e.preventDefault();
    const win = getCurrentWindow();
    if (e.detail >= 2) {
      call('window:maximize').catch(() => {});
    } else {
      win.startDragging().catch(() => {});
    }
  });
}

export function installTauriBridge() {
  if (!isTauri() || (window as any).moonweel) return;

  const api = {
    // App & Window
    init: () => call('app:init'),
    minimize: () => call('window:minimize'),
    maximize: () => call('window:maximize'),
    close: () => call('window:close'),
    isMaximized: () => call('window:isMaximized'),
    openExternal: (url: string) => call('window:openExternal', url),
    openPath: (targetPath: string) => call('window:openPath', targetPath),
    copyText: (text: string) => call('window:copyText', text),
    getPathForFile: (file: File) => filePaths.get(file) || (file as any)?.path || '',

    // Account
    setAccount: (username: string) => call('account:set', username),
    removeAccount: (username: string) => call('account:remove', username),
    msLogin: () => call('account:msLogin'),
    msCancel: () => call('account:msCancel'),
    msSelect: (uuid: string) => call('account:msSelect', uuid),
    msRemove: (uuid: string) => call('account:msRemove', uuid),
    msStatus: () => call('account:msStatus'),

    // Settings & System
    updateSettings: (partial: Record<string, unknown>) => call('settings:update', partial),
    getSystemInfo: () => call('settings:systemInfo'),
    detectJava: () => call('settings:detectJava'),
    browseJava: () => call('settings:browseJava'),
    installJava: () => call('settings:installJava'),

    // Profiles
    createProfile: (payload: Record<string, unknown>) => call('profile:create', payload),
    deleteProfile: (profileId: string) => call('profile:delete', profileId),
    updateProfile: (profileId: string, partial: Record<string, unknown>) => call('profile:update', profileId, partial),
    selectProfile: (profileId: string) => call('profile:select', profileId),
    openProfileFolder: (profileId: string, sub?: string) => call('profile:openFolder', profileId, sub),

    // Content management
    listContent: (profileId: string) => call('profile:listContent', profileId),
    toggleContent: (profileId: string, folder: string, filename: string) => call('profile:toggleContent', profileId, folder, filename),
    deleteContent: (profileId: string, folder: string, filename: string) => call('profile:deleteContent', profileId, folder, filename),
    uploadContent: (profileId: string, folder: string, filePaths?: string[]) => call('profile:uploadContent', profileId, folder, filePaths),
    listFiles: (profileId: string, relDir?: string) => call('profile:listFiles', profileId, relDir),
    listWorlds: (profileId: string) => call('profile:listWorlds', profileId),
    deleteWorld: (profileId: string, folderName: string) => call('profile:deleteWorld', profileId, folderName),
    listScreenshots: (profileId?: string) => call('profile:listScreenshots', profileId),
    readScreenshotFull: (fullPath: string) => call('profile:readScreenshotFull', fullPath),
    readLatestLog: (profileId: string) => call('profile:readLatestLog', profileId),
    checkUpdates: (profileId: string) => call('profile:checkUpdates', profileId),
    updateAll: (profileId: string) => call('profile:updateAll', profileId),
    installRecommended: (profileId: string, mode?: 'full' | 'lite') => call('profile:installRecommended', profileId, mode || 'full'),
    applyFpsOptions: (profileId: string) => call('profile:applyFpsOptions', profileId),
    scanCheats: (profileId: string) => call('profile:scanCheats', profileId),
    optimizeRam: () => call('settings:optimizeRam'),

    // Auto-updater
    getUpdateState: () => call('updater:getState'),
    checkForUpdates: (autoDownload = false) => call('updater:check', autoDownload),
    downloadUpdate: () => call('updater:download'),
    installUpdate: () => call('updater:install'),
    openUpdatesFolder: () => call('updater:openFolder'),

    // Skins
    listSkins: () => call('skins:list'),
    listDefaultSkins: () => call('skins:listDefaults'),
    addSkinDataUrl: (dataUrl: string, name: string, variant?: 'classic' | 'slim') => call('skins:addDataUrl', dataUrl, name, variant || 'classic'),
    pickSkinFiles: () => call('skins:pickFiles'),
    addSkinFiles: (paths: string[]) => call('skins:addFiles', paths),
    addSkinByName: (nick: string, variant?: 'classic' | 'slim', displayName?: string) => call('skins:addByName', nick, variant || 'classic', displayName),
    getSkinCatalog: (force = false) => call('skins:catalog', force),
    addSkinFromCatalog: (catalogSkinId: string) => call('skins:addFromCatalog', catalogSkinId),
    selectSkin: (skinId: string) => call('skins:select', skinId),
    updateSkin: (skinId: string, patch: { name?: string; variant?: 'classic' | 'slim' }) => call('skins:update', skinId, patch),
    deleteSkin: (skinId: string) => call('skins:delete', skinId),
    applySkin: (skinId: string) => call('skins:apply', skinId),

    // Modrinth
    searchModrinth: (params: Record<string, unknown>) => call('modrinth:search', params),
    installModrinth: (params: Record<string, unknown>) => call('modrinth:install', params),

    // Minecraft runner & version catalog
    listVersions: (includeSnapshots = false) => call('mc:listVersions', includeSnapshots),
    listLoaderVersions: (loader: string, mcVersion: string) => call('mc:listLoaderVersions', loader, mcVersion),
    launch: (profileId: string, quickConnect = false) => call('mc:launch', profileId, quickConnect),
    stop: (profileId: string) => call('mc:stop', profileId),
    getLogs: (profileId: string) => call('mc:getLogs', profileId),

    // Moonweel API
    getServerStatus: () => call('api:status'),
    getModpack: () => call('api:modpack'),
    getRewardStatus: () => call('api:rewardStatus'),
    claimReward: () => call('api:claimReward'),

    // Overlay, tweaks, HUD, Discord, media, lyrics, social
    toggleOverlay: () => call('overlay:toggle'),
    hideOverlay: () => call('overlay:hide'),
    openMainFromOverlay: (page?: string, discoverType?: string) => call('overlay:openMain', page, discoverType),
    getOverlayHotkeyStatus: () => call('overlay:getHotkeyStatus'),
    getGameTweaks: (profileId: string) => call('tweaks:get', profileId),
    updateGameTweaks: (profileId: string, partial: Record<string, unknown>) => call('tweaks:update', profileId, partial),
    applyGameTweakPreset: (profileId: string, presetId: string) => call('tweaks:preset', profileId, presetId),
    getSkyCatalog: (profileId?: string, force = false) => call('tweaks:skyCatalog', profileId, force),
    applyCustomSky: (profileId: string, skyId: string | null) => call('tweaks:applySky', profileId, skyId),
    enableBorderlessFullscreen: (profileId: string) => call('tweaks:enableBorderless', profileId),
    readHudConfig: (profileId: string) => call('hud:read', profileId),
    saveHudConfig: (profileId: string, patch: Record<string, unknown>) => call('hud:save', profileId, patch),
    getDiscordStatus: () => call('discord:status'),
    reconnectDiscord: () => call('discord:test'),
    getMediaState: () => call('media:state'),
    mediaCommand: (cmd: string, args?: Record<string, unknown>) => call('media:command', cmd, args || {}),
    openSpotify: (webFallback = false) => call('media:openSpotify', Boolean(webFallback)),
    getLyrics: (params: Record<string, unknown>) => call('lyrics:get', params),
    getSocialState: () => call('social:get'),
    sendSocialChat: (text: string) => call('social:send', text),

    // Events
    onNavigate: (cb: (data: { page?: string; discoverType?: string }) => void) => on('launcher:navigate', cb),
    onOverlayRefresh: (cb: () => void) => on('overlay:refresh', () => cb()),
    onProgress: (cb: (data: any) => void) => on('launcher:progress', cb),
    onLog: (cb: (data: any) => void) => on('launcher:log', cb),
    onStateChange: (cb: (data: any) => void) => on('launcher:state', cb),
    onUpdateState: (cb: (data: any) => void) => on('launcher:update', cb),
    onMediaUpdate: (cb: (data: any) => void) => on('media:update', cb),
    onSocialUpdate: (cb: (data: any) => void) => on('social:update', cb),
    onToast: (cb: (data: { kind: 'success' | 'error' | 'info'; text: string }) => void) => on('launcher:toast', cb),

    // v4 marker for UI tweaks
    runtime: 'rust' as const
  };

  (window as any).moonweel = api;
  installDragDrop();
  installTitlebarDrag();
  // Block the WebView2 default context menu / reload shortcuts like the Electron build (no menu).
  window.addEventListener('contextmenu', (e) => {
    const t = e.target as HTMLElement | null;
    if (t && (t.closest('input, textarea') || window.getSelection()?.toString())) return;
    e.preventDefault();
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'F5' || (e.ctrlKey && (e.key === 'r' || e.key === 'R')) || (e.ctrlKey && e.key.toLowerCase() === 'p')) {
      e.preventDefault();
    }
  });
}
