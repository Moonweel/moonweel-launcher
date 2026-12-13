import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, AlertCircle, Info, RefreshCw, X } from 'lucide-react';
import {
  BlockedModHit,
  ContentItem,
  ContentType,
  InstanceTab,
  LaunchProgress,
  LauncherConfig,
  LauncherSettings,
  LoaderType,
  LogEntry,
  PageId,
  Profile,
  RecommendedMod,
  RewardStatus,
  RunningInstance,
  SavedSkinItem,
  ServerStatus,
  ToastMessage,
  UpdateState,
  loaderLabel
} from './types';
import { NavRail } from './components/NavRail';
import { WindowStrip } from './components/WindowStrip';
import { InstanceView } from './components/InstanceView';
import { HomeView } from './components/HomeView';
import { DiscoverView } from './components/DiscoverView';
import { SkinSelectorView } from './components/SkinSelectorView';
import { RewardView } from './components/RewardView';
import { ScreenshotsView } from './components/ScreenshotsView';
import { ClientPanelView } from './components/ClientPanelView';
import { SettingsSection, SettingsView } from './components/SettingsView';
import { CreateProfileModal } from './components/CreateProfileModal';
import { CheatBlockedModal } from './components/CheatBlockedModal';
import { SplashIntro } from './components/SplashIntro';
import { WinterSnowBackdrop } from './components/WinterSnowBackdrop';

const DEMO_PREVIEW_ITEMS: ContentItem[] = [
  { id: 'd1', folder: 'mods', type: 'mod', filename: 'sodium-fabric-0.6.13+mc1.21.11.jar', displayName: 'Sodium', modId: 'sodium', version: '0.6.13+mc1.21.11', author: 'jellysquid3', iconDataUrl: null, size: 1240000, mtimeMs: 1, enabled: true, blocked: false, blockedReason: null },
  { id: 'd2', folder: 'mods', type: 'mod', filename: 'lithium-fabric-0.15.4+mc1.21.11.jar', displayName: 'Lithium', modId: 'lithium', version: '0.15.4+mc1.21.11', author: 'jellysquid3', iconDataUrl: null, size: 780000, mtimeMs: 2, enabled: true, blocked: false, blockedReason: null },
  { id: 'd3', folder: 'mods', type: 'mod', filename: 'fabric-api-0.119.2+1.21.11.jar', displayName: 'Fabric API', modId: 'fabric-api', version: '0.119.2+1.21.11', author: 'modmuss50', iconDataUrl: null, size: 2350000, mtimeMs: 3, enabled: true, blocked: false, blockedReason: null },
  { id: 'd4', folder: 'mods', type: 'mod', filename: 'voicechat-fabric-1.21.11-2.5.30.jar', displayName: 'Simple Voice Chat', modId: 'voicechat', version: '1.21.11-2.5.30', author: 'henkelmax', iconDataUrl: null, size: 6120000, mtimeMs: 4, enabled: true, blocked: false, blockedReason: null },
  { id: 'd5', folder: 'mods', type: 'mod', filename: 'iris-fabric-1.8.8+mc1.21.11.jar', displayName: 'Iris Shaders', modId: 'iris', version: '1.8.8+mc1.21.11', author: 'coderbot', iconDataUrl: null, size: 2890000, mtimeMs: 5, enabled: true, blocked: false, blockedReason: null },
  { id: 'd6', folder: 'mods', type: 'mod', filename: 'BetterHurtCam-1.12.0+mc1.21.11.jar', displayName: 'BetterHurtCam', modId: 'betterhurtcam', version: '1.12.0+mc1.21.11', author: 'uku', iconDataUrl: null, size: 118000, mtimeMs: 6, enabled: true, blocked: false, blockedReason: null },
  { id: 'd7', folder: 'mods', type: 'mod', filename: 'dynamic-fps-3.11.6+minecraft-1.21.11.jar', displayName: 'Dynamic FPS', modId: 'dynamic_fps', version: '3.11.6', author: 'juliand665', iconDataUrl: null, size: 420000, mtimeMs: 7, enabled: true, blocked: false, blockedReason: null },
  { id: 'd8', folder: 'mods', type: 'mod', filename: 'ferritecore-8.0.0-fabric.jar', displayName: 'FerriteCore', modId: 'ferritecore', version: '8.0.0-fabric', author: 'malte0811', iconDataUrl: null, size: 132000, mtimeMs: 8, enabled: true, blocked: false, blockedReason: null },
  { id: 'd9', folder: 'mods', type: 'mod', filename: 'modmenu-13.0.3.jar', displayName: 'Mod Menu', modId: 'modmenu', version: '13.0.3', author: 'Prospector', iconDataUrl: null, size: 580000, mtimeMs: 9, enabled: true, blocked: false, blockedReason: null },
  { id: 'd10', folder: 'mods', type: 'mod', filename: 'Zoomify-2.14.2+1.21.11.jar', displayName: 'Zoomify', modId: 'zoomify', version: '2.14.2+1.21.11', author: 'isXander', iconDataUrl: null, size: 495000, mtimeMs: 10, enabled: false, blocked: false, blockedReason: null }
];

export default function App() {
  const [config, setConfig] = useState<LauncherConfig | null>(null);
  const [appVersion, setAppVersion] = useState('3.0.20');
  const [showSplash, setShowSplash] = useState(true);
  const handleSplashDone = useCallback(() => setShowSplash(false), []);
  const lastLaunchConnectRef = useRef(false);
  const [updateBannerDismissed, setUpdateBannerDismissed] = useState(false);
  const [winFocused, setWinFocused] = useState(() => (typeof document !== 'undefined' ? document.hasFocus() : true));
  const pendingLogsRef = useRef<LogEntry[]>([]);
  const gameIdleRef = useRef(false);
  const [osVersion, setOsVersion] = useState('Windows');
  const [updateState, setUpdateState] = useState<UpdateState | null>(null);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [modUpdateCount, setModUpdateCount] = useState(0);
  const [dataRoot, setDataRoot] = useState('');
  const [hwidShort, setHwidShort] = useState('');
  const [supportedVersions, setSupportedVersions] = useState<string[]>(['1.21.11']);
  const [running, setRunning] = useState<RunningInstance[]>([]);
  const [launching, setLaunching] = useState<string[]>([]);
  const [isMaximized, setIsMaximized] = useState(false);
  const [demoMode, setDemoMode] = useState(false);

  const [history, setHistory] = useState<PageId[]>(['home']);
  const [histIdx, setHistIdx] = useState(0);
  const page = history[histIdx] || 'instance';

  const [instanceTab, setInstanceTab] = useState<InstanceTab>('content');
  const [discoverType, setDiscoverType] = useState<ContentType>('mod');

  const [items, setItems] = useState<ContentItem[]>([]);
  const [loadingItems, setLoadingItems] = useState(false);
  const [progress, setProgress] = useState<LaunchProgress | null>(null);
  const [logsByProfile, setLogsByProfile] = useState<Record<string, LogEntry[]>>({});

  const [serverStatus, setServerStatus] = useState<ServerStatus | null>(null);
  const [recommended, setRecommended] = useState<RecommendedMod[]>([]);
  const [rewardStatus, setRewardStatus] = useState<RewardStatus | null>(null);
  const [claimingReward, setClaimingReward] = useState(false);
  const [claimMessage, setClaimMessage] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  const [installingPack, setInstallingPack] = useState(false);
  const [updatingAll, setUpdatingAll] = useState(false);
  const [installingSlug, setInstallingSlug] = useState<string | null>(null);

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [editingProfile, setEditingProfile] = useState<Profile | null>(null);
  const [settingsSection, setSettingsSection] = useState<SettingsSection>('appearance');
  const [msConfigured, setMsConfigured] = useState(false);
  const [msLoggingIn, setMsLoggingIn] = useState(false);
  const [skins, setSkins] = useState<SavedSkinItem[]>([]);
  const [activeSkinId, setActiveSkinId] = useState('');
  const [blockedModalHits, setBlockedModalHits] = useState<BlockedModHit[] | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const toastSeq = useRef(1);
  const settingsSeq = useRef(0);

  const notify = useCallback((kind: 'success' | 'error' | 'info', text: string) => {
    const id = toastSeq.current++;
    setToasts((prev) => [...prev.slice(-3), { id, kind, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  const navigate = useCallback(
    (next: PageId) => {
      setHistory((prev) => {
        const sliced = prev.slice(0, histIdx + 1);
        // Clicking the page you're already on must stay there (old code advanced the index past the end -> Instance page)
        if (sliced[sliced.length - 1] === next) {
          setHistIdx(sliced.length - 1);
          return sliced;
        }
        const nextHist = [...sliced, next].slice(-20);
        setHistIdx(nextHist.length - 1);
        return nextHist;
      });
    },
    [histIdx]
  );

  const loadContent = useCallback(
    async (profileId: string, isDemo = demoMode) => {
      if (isDemo) {
        setItems(DEMO_PREVIEW_ITEMS);
        return;
      }
      setLoadingItems(true);
      try {
        const r = await window.moonweel.listContent(profileId);
        if (r?.ok) setItems(r.items || []);
      } catch {
        // keep previous list; never leave the spinner stuck
      } finally {
        setLoadingItems(false);
      }
    },
    [demoMode]
  );

  const refreshStatus = useCallback(async () => {
    const st = await window.moonweel.getServerStatus();
    if (st) setServerStatus(st);
  }, []);

  const refreshReward = useCallback(async () => {
    const rs = await window.moonweel.getRewardStatus();
    if (rs) setRewardStatus(rs);
  }, []);

  const refreshSkins = useCallback(async () => {
    try {
      const r = await window.moonweel.listSkins?.();
      if (r?.ok) {
        setSkins(r.skins || []);
        setActiveSkinId(r.activeSkinId || '');
      }
    } catch {}
  }, []);

  useEffect(() => {
    window.moonweel.init().then((data: any) => {
      const cfg: LauncherConfig = data.config;
      const isDemo = Boolean(data.demoMode);
      if (isDemo && !cfg.activeUsername) {
        cfg.activeUsername = 'moonweel';
        cfg.profiles[0].playtimeSeconds = 148 * 3600 + 24 * 60;
        cfg.profiles[0].lastPlayed = Date.now() - 4 * 60 * 1000;
      }
      setDemoMode(isDemo);
      if (isDemo) setShowSplash(false);
      setConfig(cfg);
      setAppVersion(data.appVersion || '3.0.0');
      if (data.justUpdated?.to) {
        const fromTxt = data.justUpdated.from ? `v${data.justUpdated.from} → ` : '';
        notify('success', `Moonweel Launcher güncellendi! (${fromTxt}v${data.justUpdated.to})`);
      } else if (data.updateFailed?.to) {
        notify('error', `v${data.updateFailed.to} güncellemesi kurulamadı (antivirüs/izin engeli olabilir). Güncelle'ye basarak tekrar deneyebilirsin.`);
      }
      setOsVersion(data.osVersion || 'Windows');
      if (data.updateState) setUpdateState(data.updateState);
      if (isDemo && data.capturePage) {
        setHistory([data.capturePage as PageId]);
        setHistIdx(0);
      } else if (!isDemo && cfg.settings?.startPage === 'instance') {
        setHistory(['instance']);
        setHistIdx(0);
      } else {
        setHistory(['home']);
        setHistIdx(0);
      }
      setDataRoot(data.dataRoot || '');
      setHwidShort(data.hwidShort || '');
      setSupportedVersions(data.supportedVersions || ['1.21.11']);
      setRunning(data.running || []);
      setLaunching(data.launching || []);
      setIsMaximized(Boolean(data.isMaximized));
      loadContent(cfg.activeProfileId, isDemo);
    }).catch(() => {
      // Never leave the user staring at the splash forever if init fails
      setShowSplash(false);
      notify('error', 'Launcher başlatılırken bir hata oluştu. Lütfen launcher’ı yeniden aç.');
    });

    refreshStatus();
    refreshSkins();
    window.moonweel.msStatus?.().then((ms: any) => setMsConfigured(Boolean(ms?.configured))).catch(() => {});
    window.moonweel.getModpack().then((mp: any) => {
      if (mp?.mods) setRecommended(mp.mods);
    });

    let statusTicks = 0;
    const interval = setInterval(() => {
      statusTicks++;
      // When Minecraft is running and the launcher is in the background, refresh every 120s instead of 30s
      if (gameIdleRef.current && statusTicks % 4 !== 0) return;
      refreshStatus();
    }, 30000);
    const logFlushTimer = setInterval(() => {
      if (gameIdleRef.current) return;
      const batch = pendingLogsRef.current;
      if (batch.length === 0) return;
      pendingLogsRef.current = [];
      setLogsByProfile((prev) => {
        const next = { ...prev };
        for (const entry of batch) {
          const cur = next[entry.profileId] ? [...next[entry.profileId]] : [];
          cur.push(entry);
          next[entry.profileId] = cur.length > 800 ? cur.slice(-800) : cur;
        }
        return next;
      });
    }, 750);
    const onFocus = () => setWinFocused(true);
    const onBlur = () => setWinFocused(false);
    const onVis = () => setWinFocused(!document.hidden && document.hasFocus());
    window.addEventListener('focus', onFocus);
    window.addEventListener('blur', onBlur);
    document.addEventListener('visibilitychange', onVis);
    const unsubProg = window.moonweel.onProgress((p: LaunchProgress) => {
      setProgress(p.active ? p : null);
    });
    const unsubLog = window.moonweel.onLog((entry: LogEntry) => {
      pendingLogsRef.current.push(entry);
      if (pendingLogsRef.current.length > 800) {
        pendingLogsRef.current.splice(0, pendingLogsRef.current.length - 800);
      }
    });
    const unsubState = window.moonweel.onStateChange((st: any) => {
      if (st.config) setConfig({ ...st.config });
      if (st.running) setRunning(st.running);
      if (st.launching) setLaunching(st.launching);
      if (typeof st.isMaximized === 'boolean') setIsMaximized(st.isMaximized);
    });
    const unsubUpd = window.moonweel.onUpdateState
      ? window.moonweel.onUpdateState((u: UpdateState) => setUpdateState(u))
      : () => {};
    const unsubNav = window.moonweel.onNavigate
      ? window.moonweel.onNavigate((d: { page?: string; discoverType?: string }) => {
          if (d?.discoverType === 'mod' || d?.discoverType === 'resourcepack' || d?.discoverType === 'shader') {
            setDiscoverType(d.discoverType);
          }
          if (d?.page) {
            setHistory((prev) => {
              const next = [...prev.slice(-19), d.page as PageId];
              setHistIdx(next.length - 1);
              return next;
            });
          }
        })
      : () => {};
    const unsubToast = window.moonweel.onToast
      ? window.moonweel.onToast((t: { kind: 'success' | 'error' | 'info'; text: string }) => {
          if (t?.text) notify(t.kind || 'info', t.text);
        })
      : () => {};
    const unsubSocial = window.moonweel.onSocialUpdate
      ? window.moonweel.onSocialUpdate((s: { activeLaunchers?: number }) => {
          if (typeof s?.activeLaunchers === 'number') {
            setServerStatus((prev) =>
              prev && prev.activeLaunchers !== s.activeLaunchers
                ? { ...prev, activeLaunchers: s.activeLaunchers! }
                : prev
            );
          }
        })
      : () => {};

    return () => {
      clearInterval(interval);
      clearInterval(logFlushTimer);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('visibilitychange', onVis);
      unsubProg();
      unsubLog();
      unsubState();
      unsubUpd();
      unsubNav();
      unsubToast();
      unsubSocial();
    };
  }, []);

  // Apply color theme, accent palette & rendering effects live
  useEffect(() => {
    const theme = config?.settings?.theme || 'sapphire';
    const accent = config?.settings?.accent || 'sky';
    const effects = config?.settings?.advancedRendering !== false;
    const root = document.documentElement;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const resolved = theme === 'system' ? (mq.matches ? 'sapphire' : 'light') : theme;
      root.setAttribute('data-theme', resolved);
      root.classList.toggle('dark', resolved !== 'light');
    };
    apply();
    root.setAttribute('data-accent', accent);
    root.setAttribute('data-effects', effects ? 'on' : 'off');
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [config?.settings?.theme, config?.settings?.accent, config?.settings?.advancedRendering]);

  useEffect(() => {
    if (!config) return;
    loadContent(config.activeProfileId);
    if (!demoMode) {
      window.moonweel.checkUpdates(config.activeProfileId).then((r: any) => {
        setModUpdateCount(r?.ok && Array.isArray(r.updates) ? r.updates.length : 0);
      }).catch(() => {});
    }
    window.moonweel.getLogs(config.activeProfileId).then((r: any) => {
      if (r?.ok && r.logs?.length) {
        setLogsByProfile((prev) => ({ ...prev, [config.activeProfileId]: r.logs }));
      }
    });
  }, [config?.activeProfileId]);

  useEffect(() => {
    const idle = running.length > 0 && !winFocused;
    gameIdleRef.current = idle;
    document.documentElement.setAttribute('data-game-idle', idle ? 'on' : 'off');
    if (winFocused && running.length > 0 && config?.activeProfileId) {
      const pid = config.activeProfileId;
      window.moonweel.getLogs(pid).then((r: any) => {
        if (r?.ok && Array.isArray(r.logs)) {
          setLogsByProfile((prev) => ({ ...prev, [pid]: r.logs }));
        }
      }).catch(() => {});
    }
  }, [running.length, winFocused, config?.activeProfileId]);

  useEffect(() => {
    if (updateState?.phase === 'ready') {
      setUpdateBannerDismissed(false);
    }
  }, [updateState?.phase, updateState?.latestVersion]);

  useEffect(() => {
    if (!config) return;
    refreshReward();
    setClaimMessage(null);
  }, [config?.activeUsername, running.length]);

  const splashNode = showSplash ? (
    <SplashIntro
      key="mw-boot-splash"
      ready={Boolean(config)}
      appVersion={appVersion}
      username={config?.activeUsername}
      onlinePlayers={serverStatus?.server?.players}
      reduced={config?.settings?.advancedRendering === false}
      onDone={handleSplashDone}
    />
  ) : null;

  if (!config) {
    return (
      <div className="relative h-screen w-screen flex flex-col bg-canvas text-[#eaf1fb] overflow-hidden border border-borderSubtle/70">
        {splashNode}
      </div>
    );
  }

  const activeProfile = config.profiles.find((p) => p.id === config.activeProfileId) || config.profiles[0];
  const isRunning = running.some((r) => r.profileId === activeProfile.id);
  const isLaunching = launching.includes(activeProfile.id);
  const isRunningWithSession = config
    ? running.some(
        (r) => r.username.toLowerCase() === (config.activeUsername || '').toLowerCase() && Boolean(r.sessionId)
      )
    : false;
  const rewardReadyDot = Boolean(
    config?.activeUsername && !rewardStatus?.accountClaimed && !rewardStatus?.deviceClaimed
  );

  const handleSelectProfile = async (profileId: string) => {
    await window.moonweel.selectProfile(profileId);
    setConfig((prev) => (prev ? { ...prev, activeProfileId: profileId } : prev));
    navigate('instance');
  };

  const handleSetAccount = async (username: string) => {
    const r = await window.moonweel.setAccount(username);
    if (r?.ok) {
      setConfig(r.config);
      notify('success', `Aktif hesap: ${username}`);
      return true;
    }
    notify('error', r?.error || 'Geçersiz kullanıcı adı.');
    return false;
  };

  const handleRemoveAccount = async (username: string) => {
    const r = await window.moonweel.removeAccount(username);
    if (r?.ok) setConfig(r.config);
  };

  const handleMsLogin = async () => {
    setMsLoggingIn(true);
    const r = await window.moonweel.msLogin();
    setMsLoggingIn(false);
    if (r?.ok) {
      setConfig(r.config);
      notify('success', `Microsoft ile giriş yapıldı: ${r.account?.username}`);
    } else if (r?.code === 'NOT_CONFIGURED') {
      notify('info', 'Önce Ayarlar → Profil ve Cihaz bölümünden Azure Client ID tanımlayın.');
      setSettingsSection('account');
      navigate('settings');
    } else if (r?.error) {
      notify('error', r.error);
    }
  };

  const handleMsCancel = async () => {
    await window.moonweel.msCancel();
    setMsLoggingIn(false);
    notify('info', 'Microsoft girişi iptal edildi.');
  };

  const handleMsSelect = async (uuid: string) => {
    const r = await window.moonweel.msSelect(uuid);
    if (r?.ok) {
      setConfig(r.config);
      notify('success', `Aktif Microsoft hesabı: ${r.config.activeUsername}`);
    }
  };

  const handleMsRemove = async (uuid: string) => {
    const r = await window.moonweel.msRemove(uuid);
    if (r?.ok) {
      setConfig(r.config);
      notify('info', 'Microsoft hesabı kaldırıldı.');
    }
  };

  const handleLaunch = async (profileId: string, quickConnect = false) => {
    lastLaunchConnectRef.current = quickConnect;
    setLaunching((prev) => (prev.includes(profileId) ? prev : [...prev, profileId]));
    let r: any;
    try {
      r = await window.moonweel.launch(profileId, quickConnect);
    } catch (e: any) {
      setLaunching((prev) => prev.filter((id) => id !== profileId));
      notify('error', e?.message || 'Başlatma hatası.');
      return;
    }
    if (r?.ok) {
      notify('success', quickConnect ? 'Minecraft başlatılıyor · moonweel.net’e bağlanılıyor!' : 'Minecraft ana menüsü başlatılıyor!');
      return;
    }
    setLaunching((prev) => prev.filter((id) => id !== profileId));
    if (r?.blockedMods && r.blockedMods.length > 0) {
      setBlockedModalHits(r.blockedMods);
      return;
    }
    if (r?.error) {
      notify('error', r.error);
    }
  };

  const handleStop = async (profileId: string) => {
    await window.moonweel.stop(profileId);
    notify('info', 'Oyun durduruluyor...');
  };

  const handleToggleItem = async (item: ContentItem) => {
    if (demoMode) {
      setItems((prev) => prev.map((x) => (x.id === item.id ? { ...x, enabled: !x.enabled } : x)));
      return;
    }
    const r = await window.moonweel.toggleContent(activeProfile.id, item.folder, item.filename);
    if (r?.ok) loadContent(activeProfile.id);
  };

  const handleDeleteItem = async (item: ContentItem) => {
    if (demoMode) return;
    await window.moonweel.deleteContent(activeProfile.id, item.folder, item.filename);
    loadContent(activeProfile.id);
    notify('info', `${item.displayName} silindi.`);
  };

  const handleBulkToggle = async (list: ContentItem[], enable: boolean) => {
    for (const it of list) {
      if (it.enabled !== enable) {
        await window.moonweel.toggleContent(activeProfile.id, it.folder, it.filename);
      }
    }
    loadContent(activeProfile.id);
  };

  const handleBulkDelete = async (list: ContentItem[]) => {
    for (const it of list) {
      await window.moonweel.deleteContent(activeProfile.id, it.folder, it.filename);
    }
    loadContent(activeProfile.id);
    notify('info', `${list.length} öğe silindi.`);
  };

  const handleUploadFiles = async (folder: string, paths?: string[]) => {
    const r = await window.moonweel.uploadContent(activeProfile.id, folder, paths);
    if (r?.added?.length) {
      notify('success', `${r.added.length} dosya eklendi.`);
      loadContent(activeProfile.id);
    }
    if (r?.blocked?.length) {
      notify('error', `${r.blocked.length} yasaklı mod reddedildi: ${r.blocked.map((b: any) => b.filename).join(', ')}`);
    }
  };

  const handleUpdateAll = async () => {
    setUpdatingAll(true);
    const r = await window.moonweel.updateAll(activeProfile.id);
    setUpdatingAll(false);
    if (r?.ok) {
      setModUpdateCount(0);
      notify(r.updated > 0 ? 'success' : 'info', r.updated > 0 ? `${r.updated} mod güncellendi.` : 'Tüm modlar güncel.');
      loadContent(activeProfile.id);
    } else {
      notify('error', r?.error || 'Güncelleme kontrolü başarısız.');
    }
  };

  const handleInstallRecommended = async (mode: 'full' | 'lite' = 'full') => {
    setInstallingPack(true);
    const r = await window.moonweel.installRecommended(activeProfile.id, mode);
    setInstallingPack(false);
    if (r?.ok) {
      notify(
        'success',
        `${r.installedCount} ${mode === 'lite' ? 'Saf FPS Lite' : 'Ultra FPS + PvP'} modu kuruldu.`
      );
      loadContent(activeProfile.id);
    } else {
      notify('error', r?.error || 'Önerilen paket kurulamadı.');
    }
  };

  const handleApplyFpsOptions = async () => {
    const r = await window.moonweel.applyFpsOptions(activeProfile.id);
    if (r?.ok) {
      notify(
        'success',
        `${activeProfile.name}: ${r.updatedKeys} FPS ayarı uygulandı${r.backupCreated ? ' (options.txt.bak yedeklendi)' : ''}.`
      );
    } else {
      notify('error', 'FPS oyun ayarları uygulanamadı.');
    }
  };

  const handleOptimizeRam = async () => {
    const r = await window.moonweel.optimizeRam();
    if (r?.ok) {
      setConfig(r.config);
      notify('success', `Optimize edildi: ${(r.memoryMb / 1024).toFixed(1)} GB RAM · ${r.fpsPreset.toUpperCase()} + Yüksek CPU Önceliği.`);
    }
  };

  const handleCheckUpdates = async () => {
    const st = await window.moonweel.checkForUpdates(false);
    if (st) {
      setUpdateState(st);
      if (st.phase === 'up-to-date') notify('info', `En güncel sürümü kullanıyorsun (v${appVersion}).`);
      else if (st.phase === 'available') notify('success', `Yeni sürüm bulundu: v${st.latestVersion}`);
      else if (st.phase === 'error') notify('error', st.error || 'Güncelleme kontrolü başarısız.');
    }
  };

  const handleDownloadUpdate = async () => {
    notify('info', 'Yeni sürüm indiriliyor ve SHA-256 ile doğrulanacak...');
    const st = await window.moonweel.downloadUpdate();
    if (st) {
      setUpdateState(st);
      if (st.phase === 'ready') notify('success', `v${st.latestVersion} hazır! Üst çubuktan yeniden başlatabilirsin.`);
      else if (st.phase === 'error') notify('error', st.error || 'İndirme başarısız.');
    }
  };

  const handleInstallUpdate = async () => {
    if (installingUpdate) return;
    setInstallingUpdate(true);
    notify('info', 'Güncelleme başlatılıyor — 15–30 sn içinde launcher otomatik açılacak...');
    const r = await window.moonweel.installUpdate();
    if (!r?.ok) {
      setInstallingUpdate(false);
      notify('error', r?.error || 'Güncelleme başlatılamadı.');
    }
  };

  const handleInstallRecommendedSingle = async (slug: string) => {
    const official = config.profiles.find((p) => p.isOfficial) || activeProfile;
    setInstallingSlug(slug);
    const r = await window.moonweel.installModrinth({
      profileId: official.id,
      projectIdOrSlug: slug,
      projectType: 'mod'
    });
    setInstallingSlug(null);
    if (r?.ok) {
      notify('success', `${slug} → ${official.name} profiline kuruldu.`);
      if (official.id === activeProfile.id) loadContent(activeProfile.id);
    } else {
      notify('error', r?.error || `${slug} kurulamadı.`);
    }
  };

  const handleCreateProfile = async (payload: {
    name: string;
    mcVersion: string;
    loader: LoaderType;
    loaderVersion: string;
    iconColor: string;
    autoConnect: boolean;
  }) => {
    const r = await window.moonweel.createProfile(payload);
    if (r?.ok) {
      setConfig(r.config);
      navigate('instance');
      setInstanceTab('content');
      notify('success', `"${payload.name}" (${loaderLabel(payload.loader)} ${payload.mcVersion}) oluşturuldu.`);
      return true;
    }
    notify('error', r?.error || 'Profil oluşturulamadı.');
    return false;
  };

  const handleEditProfile = async (payload: {
    name: string;
    mcVersion: string;
    loader: LoaderType;
    loaderVersion: string;
    iconColor: string;
    autoConnect: boolean;
  }) => {
    if (!editingProfile) return false;
    const r = await window.moonweel.updateProfile(editingProfile.id, payload);
    if (r?.ok) {
      setConfig(r.config);
      notify('success', `Güncellendi: ${loaderLabel(payload.loader)} ${payload.mcVersion}`);
      return true;
    }
    notify('error', r?.error || 'Profil güncellenemedi.');
    return false;
  };

  const handleDeleteProfile = async () => {
    const r = await window.moonweel.deleteProfile(activeProfile.id);
    if (r?.ok) {
      setConfig(r.config);
      notify('info', 'Profil silindi.');
    } else {
      notify('error', r?.error || 'Profil silinemedi.');
    }
  };

  const handleUpdateSettings = async (partial: Partial<LauncherSettings>) => {
    const seq = ++settingsSeq.current;
    setConfig((prev) => (prev ? { ...prev, settings: { ...prev.settings, ...partial } } : prev));
    const r = await window.moonweel.updateSettings(partial);
    if (r?.ok && seq === settingsSeq.current) {
      setConfig(r.config);
      if ('msClientId' in partial) {
        window.moonweel.msStatus?.().then((ms: any) => setMsConfigured(Boolean(ms?.configured))).catch(() => {});
      }
    }
  };

  const handleClaimReward = async () => {
    setClaimingReward(true);
    setClaimMessage(null);
    const r = await window.moonweel.claimReward();
    setClaimingReward(false);
    if (r?.ok) {
      const msg = r.message || 'Tebrikler! 1× Amethyst Key hesabına teslim edildi!';
      setClaimMessage({ kind: 'success', text: msg });
      notify('success', msg);
      refreshReward();
      refreshStatus();
    } else {
      const msg = r?.error || 'Ödül teslim edilemedi.';
      setClaimMessage({ kind: 'error', text: msg });
    }
  };

  const handleCopyText = (text: string, label = 'Kopyalandı') => {
    window.moonweel.copyText(text);
    notify('success', label);
  };

  const officialId = (config.profiles.find((p) => p.isOfficial) || config.profiles[0]).id;
  const currentSkin = skins.find((s) => s.id === activeSkinId) || skins[0] || null;

  return (
    <div className="relative h-screen w-screen flex flex-row bg-canvas text-[#eef3fb] overflow-hidden border border-borderSubtle/70">
      {splashNode}

      {/* Left Slim Flagship Icon Rail (64px) */}
      <NavRail
        page={page}
        language={config.settings.language || 'tr'}
        activeUsername={config.activeUsername}
        activeAccountType={config.activeAccountType || 'offline'}
        activeMicrosoftUuid={config.activeMicrosoftUuid || ''}
        activeSkinDataUrl={currentSkin?.dataUrl || null}
        savedUsernames={config.savedUsernames}
        microsoftAccounts={config.microsoftAccounts || []}
        msConfigured={msConfigured}
        msLoggingIn={msLoggingIn}
        rewardReadyDot={rewardReadyDot}
        modUpdateCount={modUpdateCount}
        winterTheme={config.settings.winterTheme !== false}
        running={running}
        isLaunching={isLaunching}
        onToggleWinterTheme={() => handleUpdateSettings({ winterTheme: config.settings.winterTheme === false })}
        onNavigate={navigate}
        onQuickPlay={() => handleLaunch(activeProfile.id, true)}
        onQuickStop={() => handleStop(running[0]?.profileId || activeProfile.id)}
        onOpenOverlay={() => navigate('panel')}
        onSetAccount={handleSetAccount}
        onRemoveAccount={handleRemoveAccount}
        onMsLogin={handleMsLogin}
        onMsCancel={handleMsCancel}
        onMsSelect={handleMsSelect}
        onMsRemove={handleMsRemove}
        onOpenMsSettings={() => {
          setSettingsSection('account');
          navigate('settings');
        }}
      />

      {/* Right Full-Bleed Main Column */}
      <div className="relative flex-1 min-w-0 h-full flex flex-col overflow-hidden mw-canvas-bg">
        <WindowStrip
          appVersion={appVersion}
          serverStatus={serverStatus}
          updateState={updateState}
          installingUpdate={installingUpdate}
          isMaximized={isMaximized}
          onCopyIp={() => handleCopyText('moonweel.net', 'moonweel.net kopyalandı!')}
          onDownloadUpdate={handleDownloadUpdate}
          onInstallUpdate={handleInstallUpdate}
        />

        {updateState?.phase === 'ready' && !updateBannerDismissed && (
          <div className="mw-hero-keep-dark mw-banner-in shrink-0 mx-5 mb-1 rounded-xl bg-emerald-950/75 border border-emerald-400/35 px-3.5 py-1.5 flex items-center justify-between gap-3 text-[12px] z-30">
            <div className="flex items-center gap-2 min-w-0 text-emerald-100 mw-keep-white">
              <RefreshCw className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
              <span className="font-bold text-white shrink-0">Yeni sürüm v{updateState.latestVersion} hazır!</span>
              <span className="text-emerald-200/80 truncate hidden md:inline">
                {running.length > 0
                  ? 'Kurmak için önce Minecraft’ı kapatıp güncelle.'
                  : 'Tek tıkla en son sürüme geç.'}
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={installingUpdate}
                onClick={handleInstallUpdate}
                className="h-7 px-3 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-[#04130b] font-extrabold text-[11.5px] inline-flex items-center gap-1.5 disabled:opacity-65"
              >
                <RefreshCw className={`w-3 h-3 ${installingUpdate ? 'animate-spin' : ''}`} />
                {installingUpdate ? 'Başlatılıyor...' : 'Şimdi Güncelle'}
              </button>
              <button
                type="button"
                onClick={() => setUpdateBannerDismissed(true)}
                className="w-7 h-7 rounded-lg flex items-center justify-center text-emerald-200 hover:bg-emerald-500/20"
                title="Gizle"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {!showSplash && running.length === 0 && config.settings.winterTheme !== false && <WinterSnowBackdrop />}

        <main className="relative z-10 flex-1 min-h-0 min-w-0 overflow-hidden">
          <div key={page} className="mw-page-enter">
            {page === 'instance' && (
              <InstanceView
                profile={activeProfile}
                activeTab={instanceTab}
                onTabChange={setInstanceTab}
                items={items}
                loadingItems={loadingItems}
                isRunning={isRunning}
                isRunningWithSession={isRunningWithSession}
                isLaunching={isLaunching}
                progress={progress}
                logs={logsByProfile[activeProfile.id] || []}
                username={config.activeUsername}
                rewardStatus={rewardStatus}
                claimingReward={claimingReward}
                claimMessage={claimMessage}
                totalClaimed={serverStatus?.reward?.totalClaimed || 0}
                installingPack={installingPack}
                updatingAll={updatingAll}
                onLaunch={() => handleLaunch(activeProfile.id)}
                onStop={() => handleStop(activeProfile.id)}
                onRefreshContent={() => loadContent(activeProfile.id)}
                onToggleItem={handleToggleItem}
                onDeleteItem={handleDeleteItem}
                onBulkToggle={handleBulkToggle}
                onBulkDelete={handleBulkDelete}
                onUploadFiles={handleUploadFiles}
                onOpenDiscover={(type) => {
                  setDiscoverType(type);
                  navigate('discover');
                }}
                onUpdateAll={handleUpdateAll}
                onInstallRecommended={handleInstallRecommended}
                onApplyFpsOptions={handleApplyFpsOptions}
                onEditVersion={() => setEditingProfile(activeProfile)}
                onOpenOverlay={() => navigate('panel')}
                overlayHotkey={config.settings.overlayHotkey || 'F9'}
                onToggleAutoConnect={async (val) => {
                  const r = await window.moonweel.updateProfile(activeProfile.id, { autoConnect: val });
                  if (r?.ok) setConfig(r.config);
                }}
                onDeleteProfile={handleDeleteProfile}
                onClaimReward={handleClaimReward}
                onRefreshReward={refreshReward}
                onCopyText={handleCopyText}
              />
            )}

            {page === 'home' && (
              <HomeView
                profiles={config.profiles}
                activeProfile={activeProfile}
                activeUsername={config.activeUsername}
                activeAccountType={config.activeAccountType || 'offline'}
                activeSkinDataUrl={currentSkin?.dataUrl || null}
                activeSkinVariant={currentSkin?.variant || 'classic'}
                installedItems={items}
                serverStatus={serverStatus}
                rewardStatus={rewardStatus}
                running={running}
                isRunning={isRunning}
                isLaunching={isLaunching}
                progress={progress}
                onSelectProfile={async (profileId) => {
                  await window.moonweel.selectProfile(profileId);
                  setConfig((prev) => (prev ? { ...prev, activeProfileId: profileId } : prev));
                }}
                onCreateProfile={() => setShowCreateModal(true)}
                onEditVersion={() => setEditingProfile(activeProfile)}
                onLaunchMenu={() => handleLaunch(activeProfile.id, false)}
                onLaunchServer={() => handleLaunch(activeProfile.id, true)}
                onStop={() => handleStop(activeProfile.id)}
                onOpenOverlay={() => navigate('panel')}
                onOpenSkins={() => navigate('skins')}
                onOpenReward={() => navigate('reward')}
                onOpenMods={() => {
                  setInstanceTab('content');
                  navigate('instance');
                }}
                onOpenLogs={() => {
                  setInstanceTab('logs');
                  navigate('instance');
                }}
              />
            )}

            {page === 'discover' && (
              <DiscoverView
                profile={activeProfile}
                initialType={discoverType}
                installedItems={items}
                crossMinorDefault={config.settings.allowCrossMinorPacks !== false}
                onToggleCrossMinor={(v) => handleUpdateSettings({ allowCrossMinorPacks: v })}
                onInstalled={() => loadContent(activeProfile.id)}
                onNotify={notify}
              />
            )}

            {page === 'skins' && (
              <SkinSelectorView
                username={config.activeUsername}
                accountType={config.activeAccountType || 'offline'}
                isRunningWithSession={isRunningWithSession}
                skins={skins}
                activeSkinId={activeSkinId}
                pendingSkinId={config.pendingSkinId || ''}
                onRefresh={refreshSkins}
                onSelect={async (skinId) => {
                  await window.moonweel.selectSkin(skinId);
                  setActiveSkinId(skinId);
                }}
                onNotify={notify}
                onCopyText={handleCopyText}
              />
            )}

            {page === 'reward' && (
              <div className="h-full overflow-y-auto">
                <RewardView
                  username={config.activeUsername}
                  isRunningWithSession={isRunningWithSession}
                  rewardStatus={rewardStatus}
                  claiming={claimingReward}
                  claimMessage={claimMessage}
                  totalClaimed={serverStatus?.reward?.totalClaimed || 0}
                  onClaim={handleClaimReward}
                  onRefresh={refreshReward}
                  onLaunchOfficial={() => handleLaunch(officialId, true)}
                />
              </div>
            )}

            {page === 'screenshots' && <ScreenshotsView activeProfile={activeProfile} />}

            {page === 'panel' && (
              <ClientPanelView
                profile={activeProfile}
                settings={config.settings}
                isRunning={isRunning}
                onUpdateSettings={handleUpdateSettings}
                onNotify={notify}
              />
            )}

            {page === 'settings' && (
              <SettingsView
                initialSection={settingsSection}
                settings={config.settings}
                activeProfile={activeProfile}
                activeUsername={config.activeUsername}
                savedUsernames={config.savedUsernames}
                appVersion={appVersion}
                osVersion={osVersion}
                dataRoot={dataRoot}
                hwidShort={hwidShort}
                updateState={updateState}
                installingUpdate={installingUpdate}
                installingPack={installingPack}
                onUpdateSettings={handleUpdateSettings}
                onSetAccount={handleSetAccount}
                onRemoveAccount={handleRemoveAccount}
                onOptimizeRam={handleOptimizeRam}
                onApplyFpsOptions={handleApplyFpsOptions}
                onInstallRecommended={handleInstallRecommended}
                onCheckUpdates={handleCheckUpdates}
                onDownloadUpdate={handleDownloadUpdate}
                onInstallUpdate={handleInstallUpdate}
                onCopyText={handleCopyText}
                onNotify={notify}
              />
            )}
          </div>
        </main>
      </div>

      {(showCreateModal || editingProfile) && (
        <CreateProfileModal
          supportedVersions={supportedVersions}
          editProfile={editingProfile}
          onClose={() => {
            setShowCreateModal(false);
            setEditingProfile(null);
          }}
          onSubmit={editingProfile ? handleEditProfile : handleCreateProfile}
        />
      )}

      {blockedModalHits && (
        <CheatBlockedModal
          hits={blockedModalHits}
          onClose={() => setBlockedModalHits(null)}
          onDisableOne={async (filename) => {
            await window.moonweel.toggleContent(activeProfile.id, 'mods', filename);
            setBlockedModalHits((prev) => {
              const next = (prev || []).filter((h) => h.filename !== filename);
              return next.length > 0 ? next : null;
            });
            loadContent(activeProfile.id);
          }}
          onDeleteOne={async (filename) => {
            await window.moonweel.deleteContent(activeProfile.id, 'mods', filename);
            setBlockedModalHits((prev) => {
              const next = (prev || []).filter((h) => h.filename !== filename);
              return next.length > 0 ? next : null;
            });
            loadContent(activeProfile.id);
          }}
          onDisableAllAndLaunch={async () => {
            const list = blockedModalHits;
            setBlockedModalHits(null);
            for (const h of list) {
              await window.moonweel.toggleContent(activeProfile.id, 'mods', h.filename);
            }
            await loadContent(activeProfile.id);
            handleLaunch(activeProfile.id, lastLaunchConnectRef.current);
          }}
          onDeleteAllAndLaunch={async () => {
            const list = blockedModalHits;
            setBlockedModalHits(null);
            for (const h of list) {
              await window.moonweel.deleteContent(activeProfile.id, 'mods', h.filename);
            }
            await loadContent(activeProfile.id);
            handleLaunch(activeProfile.id, lastLaunchConnectRef.current);
          }}
        />
      )}

      {/* Toast Stack */}
      <div className="fixed bottom-5 right-5 z-50 flex flex-col gap-2 pointer-events-none">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`mw-toast-in relative overflow-hidden pointer-events-auto rounded-xl px-3.5 py-2.5 text-[12.5px] font-medium shadow-xl border flex items-center gap-2 max-w-[360px] backdrop-blur-md ${
              t.kind === 'success'
                ? 'bg-[#0d1f36]/95 border-sky-400/50 text-sky-100 mw-keep-white'
                : t.kind === 'error'
                ? 'bg-[#261116]/95 border-rose-500/45 text-rose-100 mw-keep-white'
                : 'bg-surface/95 border-borderSubtle text-zinc-100'
            }`}
          >
            {t.kind === 'success' && <CheckCircle2 className="w-4 h-4 text-accent shrink-0" />}
            {t.kind === 'error' && <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />}
            {t.kind === 'info' && <Info className="w-4 h-4 text-sky-400 shrink-0" />}
            <span>{t.text}</span>
            <span
              className={`mw-toast-drain absolute inset-x-0 bottom-0 h-[2px] ${
                t.kind === 'error' ? 'bg-rose-400/80' : 'bg-accent/85'
              }`}
            />
          </div>
        ))}
      </div>
    </div>
  );
}
