import React from 'react';
import { Home, Compass, Shirt, Gift, Image, Settings, Plus } from 'lucide-react';
import { PageId, Profile, RunningInstance, loaderLabel } from '../types';

interface SidebarProps {
  page: PageId;
  profiles: Profile[];
  activeProfileId: string;
  running: RunningInstance[];
  rewardReadyDot: boolean;
  onNavigate: (page: PageId) => void;
  onSelectProfile: (profileId: string) => void;
  onCreateProfile: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  page,
  profiles,
  activeProfileId,
  running,
  rewardReadyDot,
  onNavigate,
  onSelectProfile,
  onCreateProfile
}) => {
  const navItems: { id: PageId; label: string; icon: React.ReactNode; dot?: boolean }[] = [
    { id: 'home', label: 'Ana Sayfa', icon: <Home className="w-5 h-5" strokeWidth={1.85} /> },
    { id: 'discover', label: 'İçerik Keşfet (Modrinth)', icon: <Compass className="w-5 h-5" strokeWidth={1.85} /> },
    { id: 'skins', label: 'Skin Seçici (3D)', icon: <Shirt className="w-5 h-5" strokeWidth={1.85} /> },
    { id: 'reward', label: '1× Amethyst Key Ödülü', icon: <Gift className="w-5 h-5" strokeWidth={1.85} />, dot: rewardReadyDot },
    { id: 'screenshots', label: 'Ekran Görüntüleri', icon: <Image className="w-5 h-5" strokeWidth={1.85} /> },
    { id: 'settings', label: 'Ayarlar', icon: <Settings className="w-5 h-5" strokeWidth={1.85} /> }
  ];

  return (
    <aside className="w-[62px] shrink-0 bg-rail border-r border-borderSubtle/80 flex flex-col items-center py-3 gap-1.5 select-none">
      {/* Main Navigation */}
      <div className="flex flex-col items-center gap-1 w-full">
        {navItems.map((item) => {
          const active = page === item.id;
          return (
            <div key={item.id} className="relative w-full flex justify-center">
              {active && (
                <span className="absolute left-0 top-1/2 -translate-y-1/2 w-[3px] h-5 rounded-r-full bg-gradient-to-b from-accentHover to-accentDeep" />
              )}
              <button
                onClick={() => onNavigate(item.id)}
                title={item.label}
                className={`relative w-10 h-10 rounded-xl flex items-center justify-center transition-all ${
                  active
                    ? 'bg-accent/20 text-accent border border-accent/35'
                    : 'text-slate-400 hover:text-white hover:bg-surfaceHover'
                }`}
              >
                {item.icon}
                {item.dot && (
                  <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-amethyst ring-2 ring-rail" />
                )}
              </button>
            </div>
          );
        })}
      </div>

      <div className="w-7 h-px bg-borderSubtle my-2" />

      {/* Pinned Profiles */}
      <div className="flex-1 w-full flex flex-col items-center gap-2 overflow-y-auto py-0.5">
        {profiles.map((p) => {
          const active = page === 'instance' && p.id === activeProfileId;
          const isRunning = running.some((r) => r.profileId === p.id);
          const initials = p.name
            .split(/\s+/)
            .slice(0, 2)
            .map((w) => w[0]?.toUpperCase() || '')
            .join('');

          return (
            <div key={p.id} className="relative w-full flex justify-center">
              {active && (
                <span className="absolute left-0 top-1/2 -translate-y-1/2 w-[3px] h-7 rounded-r-full bg-gradient-to-b from-accentHover to-accentDeep" />
              )}
              <button
                onClick={() => onSelectProfile(p.id)}
                title={`${p.name} (${loaderLabel(p.loader)} ${p.mcVersion})`}
                className={`relative w-10 h-10 rounded-xl flex items-center justify-center overflow-hidden border transition-colors ${
                  active
                    ? 'border-accent ring-2 ring-accent/30'
                    : 'border-borderSubtle hover:border-accent/60'
                }`}
                style={
                  p.isOfficial
                    ? { background: 'linear-gradient(145deg, #12264d 0%, #0b162e 100%)' }
                    : { backgroundColor: `${p.iconColor}24` }
                }
              >
                {p.isOfficial ? (
                  <img src="./logo.png" alt={p.name} className="w-7 h-7 object-contain" />
                ) : (
                  <span className="text-[12.5px] font-bold tracking-tight" style={{ color: p.iconColor }}>
                    {initials || 'M'}
                  </span>
                )}
                {isRunning && (
                  <span className="absolute bottom-0.5 right-0.5 w-2.5 h-2.5 rounded-full bg-accent ring-2 ring-rail" />
                )}
              </button>
            </div>
          );
        })}
      </div>

      {/* Add Profile */}
      <button
        onClick={onCreateProfile}
        title="Yeni Profil Oluştur"
        className="mt-1 w-10 h-10 rounded-xl flex items-center justify-center text-zinc-400 hover:text-accent hover:bg-accent/10 border border-dashed border-borderSubtle hover:border-accent/50 transition-all"
      >
        <Plus className="w-5 h-5" />
      </button>
    </aside>
  );
};
