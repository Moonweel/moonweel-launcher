import { contextBridge, ipcRenderer, webUtils } from 'electron';

const api = {
  // App & Window
  init: () => ipcRenderer.invoke('app:init'),
  minimize: () => ipcRenderer.invoke('window:minimize'),
  maximize: () => ipcRenderer.invoke('window:maximize'),
  close: () => ipcRenderer.invoke('window:close'),
  isMaximized: () => ipcRenderer.invoke('window:isMaximized'),
  openExternal: (url: string) => ipcRenderer.invoke('window:openExternal', url),
  openPath: (targetPath: string) => ipcRenderer.invoke('window:openPath', targetPath),
  copyText: (text: string) => ipcRenderer.invoke('window:copyText', text),
  getPathForFile: (file: File) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return (file as any)?.path || '';
    }
  },

  // Account (AuthMe Offline + Microsoft OAuth2 PKCE)
  setAccount: (username: string) => ipcRenderer.invoke('account:set', username),
  removeAccount: (username: string) => ipcRenderer.invoke('account:remove', username),
  msLogin: () => ipcRenderer.invoke('account:msLogin'),
  msCancel: () => ipcRenderer.invoke('account:msCancel'),
  msSelect: (uuid: string) => ipcRenderer.invoke('account:msSelect', uuid),
  msRemove: (uuid: string) => ipcRenderer.invoke('account:msRemove', uuid),
  msStatus: () => ipcRenderer.invoke('account:msStatus'),

  // Settings & System
  updateSettings: (partial: Record<string, unknown>) => ipcRenderer.invoke('settings:update', partial),
  getSystemInfo: () => ipcRenderer.invoke('settings:systemInfo'),
  detectJava: () => ipcRenderer.invoke('settings:detectJava'),
  browseJava: () => ipcRenderer.invoke('settings:browseJava'),
  installJava: () => ipcRenderer.invoke('settings:installJava'),

  // Profiles
  createProfile: (payload: { name: string; mcVersion: string; loader: string; loaderVersion?: string; iconColor: string; autoConnect: boolean }) =>
    ipcRenderer.invoke('profile:create', payload),
  deleteProfile: (profileId: string) => ipcRenderer.invoke('profile:delete', profileId),
  updateProfile: (profileId: string, partial: Record<string, unknown>) =>
    ipcRenderer.invoke('profile:update', profileId, partial),
  selectProfile: (profileId: string) => ipcRenderer.invoke('profile:select', profileId),
  openProfileFolder: (profileId: string, sub?: string) => ipcRenderer.invoke('profile:openFolder', profileId, sub),

  // Content management
  listContent: (profileId: string) => ipcRenderer.invoke('profile:listContent', profileId),
  toggleContent: (profileId: string, folder: string, filename: string) =>
    ipcRenderer.invoke('profile:toggleContent', profileId, folder, filename),
  deleteContent: (profileId: string, folder: string, filename: string) =>
    ipcRenderer.invoke('profile:deleteContent', profileId, folder, filename),
  uploadContent: (profileId: string, folder: string, filePaths?: string[]) =>
    ipcRenderer.invoke('profile:uploadContent', profileId, folder, filePaths),
  listFiles: (profileId: string, relDir?: string) => ipcRenderer.invoke('profile:listFiles', profileId, relDir),
  listWorlds: (profileId: string) => ipcRenderer.invoke('profile:listWorlds', profileId),
  deleteWorld: (profileId: string, folderName: string) => ipcRenderer.invoke('profile:deleteWorld', profileId, folderName),
  listScreenshots: (profileId?: string) => ipcRenderer.invoke('profile:listScreenshots', profileId),
  readScreenshotFull: (fullPath: string) => ipcRenderer.invoke('profile:readScreenshotFull', fullPath),
  readLatestLog: (profileId: string) => ipcRenderer.invoke('profile:readLatestLog', profileId),
  checkUpdates: (profileId: string) => ipcRenderer.invoke('profile:checkUpdates', profileId),
  updateAll: (profileId: string) => ipcRenderer.invoke('profile:updateAll', profileId),
  installRecommended: (profileId: string, mode?: 'full' | 'lite') =>
    ipcRenderer.invoke('profile:installRecommended', profileId, mode || 'full'),
  applyFpsOptions: (profileId: string) => ipcRenderer.invoke('profile:applyFpsOptions', profileId),
  scanCheats: (profileId: string) => ipcRenderer.invoke('profile:scanCheats', profileId),
  optimizeRam: () => ipcRenderer.invoke('settings:optimizeRam'),

  // Auto-updater
  getUpdateState: () => ipcRenderer.invoke('updater:getState'),
  checkForUpdates: (autoDownload = false) => ipcRenderer.invoke('updater:check', autoDownload),
  downloadUpdate: () => ipcRenderer.invoke('updater:download'),
  installUpdate: () => ipcRenderer.invoke('updater:install'),
  openUpdatesFolder: () => ipcRenderer.invoke('updater:openFolder'),

  // Skins
  listSkins: () => ipcRenderer.invoke('skins:list'),
  listDefaultSkins: () => ipcRenderer.invoke('skins:listDefaults'),
  addSkinDataUrl: (dataUrl: string, name: string, variant?: 'classic' | 'slim') =>
    ipcRenderer.invoke('skins:addDataUrl', dataUrl, name, variant || 'classic'),
  pickSkinFiles: () => ipcRenderer.invoke('skins:pickFiles'),
  addSkinFiles: (paths: string[]) => ipcRenderer.invoke('skins:addFiles', paths),
  addSkinByName: (nick: string, variant?: 'classic' | 'slim', displayName?: string) =>
    ipcRenderer.invoke('skins:addByName', nick, variant || 'classic', displayName),
  getSkinCatalog: (force = false) => ipcRenderer.invoke('skins:catalog', force),
  addSkinFromCatalog: (catalogSkinId: string) => ipcRenderer.invoke('skins:addFromCatalog', catalogSkinId),
  selectSkin: (skinId: string) => ipcRenderer.invoke('skins:select', skinId),
  updateSkin: (skinId: string, patch: { name?: string; variant?: 'classic' | 'slim' }) =>
    ipcRenderer.invoke('skins:update', skinId, patch),
  deleteSkin: (skinId: string) => ipcRenderer.invoke('skins:delete', skinId),
  applySkin: (skinId: string) => ipcRenderer.invoke('skins:apply', skinId),

  // Modrinth
  searchModrinth: (params: Record<string, unknown>) => ipcRenderer.invoke('modrinth:search', params),
  installModrinth: (params: { profileId: string; projectIdOrSlug: string; projectType: 'mod' | 'resourcepack' | 'shader'; crossMinor?: boolean }) =>
    ipcRenderer.invoke('modrinth:install', params),

  // Minecraft runner & version catalog
  listVersions: (includeSnapshots = false) => ipcRenderer.invoke('mc:listVersions', includeSnapshots),
  listLoaderVersions: (loader: string, mcVersion: string) => ipcRenderer.invoke('mc:listLoaderVersions', loader, mcVersion),
  launch: (profileId: string, quickConnect = false) => ipcRenderer.invoke('mc:launch', profileId, quickConnect),
  stop: (profileId: string) => ipcRenderer.invoke('mc:stop', profileId),
  getLogs: (profileId: string) => ipcRenderer.invoke('mc:getLogs', profileId),

  // Moonweel API
  getServerStatus: () => ipcRenderer.invoke('api:status'),
  getModpack: () => ipcRenderer.invoke('api:modpack'),
  getRewardStatus: () => ipcRenderer.invoke('api:rewardStatus'),
  claimReward: () => ipcRenderer.invoke('api:claimReward'),

  // Quick In-Game Overlay, Game Tweaks & Discord Rich Presence
  toggleOverlay: () => ipcRenderer.invoke('overlay:toggle'),
  hideOverlay: () => ipcRenderer.invoke('overlay:hide'),
  openMainFromOverlay: (page?: string, discoverType?: string) =>
    ipcRenderer.invoke('overlay:openMain', page, discoverType),
  getOverlayHotkeyStatus: () => ipcRenderer.invoke('overlay:getHotkeyStatus'),
  getGameTweaks: (profileId: string) => ipcRenderer.invoke('tweaks:get', profileId),
  updateGameTweaks: (profileId: string, partial: Record<string, unknown>) =>
    ipcRenderer.invoke('tweaks:update', profileId, partial),
  applyGameTweakPreset: (profileId: string, presetId: 'turbo-fps' | 'ultra-fps' | 'balanced' | 'sky-visual') =>
    ipcRenderer.invoke('tweaks:preset', profileId, presetId),
  getSkyCatalog: (profileId?: string, force = false) =>
    ipcRenderer.invoke('tweaks:skyCatalog', profileId, force),
  applyCustomSky: (profileId: string, skyId: string | null) =>
    ipcRenderer.invoke('tweaks:applySky', profileId, skyId),
  enableBorderlessFullscreen: (profileId: string) =>
    ipcRenderer.invoke('tweaks:enableBorderless', profileId),
  readHudConfig: (profileId: string) => ipcRenderer.invoke('hud:read', profileId),
  saveHudConfig: (profileId: string, patch: Record<string, unknown>) =>
    ipcRenderer.invoke('hud:save', profileId, patch),
  getDiscordStatus: () => ipcRenderer.invoke('discord:status'),
  reconnectDiscord: () => ipcRenderer.invoke('discord:test'),
  getMediaState: () => ipcRenderer.invoke('media:state'),
  mediaCommand: (cmd: string, args?: Record<string, unknown>) => ipcRenderer.invoke('media:command', cmd, args || {}),
  openSpotify: (webFallback = false) => ipcRenderer.invoke('media:openSpotify', Boolean(webFallback)),
  getLyrics: (params: { title: string; artist?: string; album?: string; durationSec?: number }) =>
    ipcRenderer.invoke('lyrics:get', params),
  getSocialState: () => ipcRenderer.invoke('social:get'),
  sendSocialChat: (text: string) => ipcRenderer.invoke('social:send', text),

  // Events
  onNavigate: (cb: (data: { page?: string; discoverType?: string }) => void) => {
    const handler = (_ev: unknown, data: any) => cb(data);
    ipcRenderer.on('launcher:navigate', handler);
    return () => ipcRenderer.removeListener('launcher:navigate', handler);
  },
  onOverlayRefresh: (cb: () => void) => {
    const handler = () => cb();
    ipcRenderer.on('overlay:refresh', handler);
    return () => ipcRenderer.removeListener('overlay:refresh', handler);
  },
  onProgress: (cb: (data: any) => void) => {
    const handler = (_ev: unknown, data: any) => cb(data);
    ipcRenderer.on('launcher:progress', handler);
    return () => ipcRenderer.removeListener('launcher:progress', handler);
  },
  onLog: (cb: (data: any) => void) => {
    const handler = (_ev: unknown, data: any) => cb(data);
    ipcRenderer.on('launcher:log', handler);
    return () => ipcRenderer.removeListener('launcher:log', handler);
  },
  onStateChange: (cb: (data: any) => void) => {
    const handler = (_ev: unknown, data: any) => cb(data);
    ipcRenderer.on('launcher:state', handler);
    return () => ipcRenderer.removeListener('launcher:state', handler);
  },
  onUpdateState: (cb: (data: any) => void) => {
    const handler = (_ev: unknown, data: any) => cb(data);
    ipcRenderer.on('launcher:update', handler);
    return () => ipcRenderer.removeListener('launcher:update', handler);
  },
  onMediaUpdate: (cb: (data: any) => void) => {
    const handler = (_ev: unknown, data: any) => cb(data);
    ipcRenderer.on('media:update', handler);
    return () => ipcRenderer.removeListener('media:update', handler);
  },
  onSocialUpdate: (cb: (data: any) => void) => {
    const handler = (_ev: unknown, data: any) => cb(data);
    ipcRenderer.on('social:update', handler);
    return () => ipcRenderer.removeListener('social:update', handler);
  },
  onToast: (cb: (data: { kind: 'success' | 'error' | 'info'; text: string }) => void) => {
    const handler = (_ev: unknown, data: any) => cb(data);
    ipcRenderer.on('launcher:toast', handler);
    return () => ipcRenderer.removeListener('launcher:toast', handler);
  }
};

contextBridge.exposeInMainWorld('moonweel', api);
