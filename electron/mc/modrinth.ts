import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { BlacklistPayload } from '../apiClient';

const MODRINTH_API = 'https://api.modrinth.com/v2';
const HEADERS = { 'User-Agent': 'MoonweelNetwork/MoonweelLauncher/1.0.0 (moonweel.net)' };

export type ContentType = 'mod' | 'resourcepack' | 'shader';

export function folderForContentType(type: ContentType): string {
  if (type === 'resourcepack') return 'resourcepacks';
  if (type === 'shader') return 'shaderpacks';
  return 'mods';
}

export interface ModrinthSearchHit {
  project_id: string;
  slug: string;
  title: string;
  description: string;
  author: string;
  downloads: number;
  icon_url: string;
  categories: string[];
  project_type: ContentType;
  blocked: boolean;
}

const MINOR_COMPAT_121 = ['1.21.11', '1.21.10', '1.21.9', '1.21.8', '1.21.7', '1.21.6', '1.21.5', '1.21.4', '1.21.3', '1.21.2', '1.21.1', '1.21'];

function expandPackVersions(mcVersion: string, projectType: ContentType, crossMinor?: boolean): string[] {
  if (!mcVersion) return [];
  if (crossMinor && projectType !== 'mod' && mcVersion.startsWith('1.21')) {
    return Array.from(new Set([mcVersion, ...MINOR_COMPAT_121]));
  }
  return [mcVersion];
}

export async function searchModrinth(params: {
  query: string;
  projectType: ContentType;
  mcVersion: string;
  loader: string;
  category?: string;
  index?: string;
  limit?: number;
  offset?: number;
  crossMinor?: boolean;
  blacklist: BlacklistPayload;
}): Promise<{ hits: ModrinthSearchHit[]; total_hits: number }> {
  const facets: string[][] = [[`project_type:${params.projectType}`]];
  const versions = expandPackVersions(params.mcVersion, params.projectType, params.crossMinor);
  if (versions.length > 0) {
    facets.push(versions.map((v) => `versions:${v}`));
  }
  if (params.projectType === 'mod' && params.loader && params.loader !== 'vanilla') {
    facets.push([`categories:${params.loader}`]);
  }
  if (params.category) {
    facets.push([`categories:${params.category}`]);
  }
  const lim = Math.max(1, Math.min(50, Number(params.limit || 30)));
  const off = Math.max(0, Number(params.offset || 0));
  const qs = new URLSearchParams({
    query: params.query || '',
    facets: JSON.stringify(facets),
    index: params.index || 'downloads',
    limit: String(lim),
    offset: String(off)
  });
  const res = await fetch(`${MODRINTH_API}/search?${qs}`, { headers: HEADERS });
  if (!res.ok) throw new Error(`Modrinth arama hatası (HTTP ${res.status})`);
  const data: any = await res.json();
  const idSet = new Set(params.blacklist.modIds.map((s) => s.toLowerCase()));
  const hits: ModrinthSearchHit[] = (data.hits || []).map((h: any) => {
    const slug = String(h.slug || '').toLowerCase();
    const title = String(h.title || '').toLowerCase();
    const blocked =
      params.projectType === 'mod' &&
      (idSet.has(slug) || params.blacklist.filenameTokens.some((t) => slug.includes(t) || title === t));
    return {
      project_id: h.project_id,
      slug: h.slug,
      title: h.title,
      description: h.description || '',
      author: h.author || '',
      downloads: h.downloads || 0,
      icon_url: h.icon_url || '',
      categories: h.categories || [],
      project_type: h.project_type || params.projectType,
      blocked
    };
  });
  return { hits, total_hits: data.total_hits || 0 };
}

export async function getCompatibleVersion(
  projectIdOrSlug: string,
  mcVersion: string,
  loader: string,
  projectType: ContentType,
  crossMinor = false
): Promise<any | null> {
  const tryVersions = expandPackVersions(mcVersion, projectType, crossMinor);
  const qs = new URLSearchParams();
  qs.set('game_versions', JSON.stringify([mcVersion]));
  if (projectType === 'mod' && loader !== 'vanilla') {
    qs.set('loaders', JSON.stringify([loader]));
  } else if (projectType === 'shader') {
    qs.set('loaders', JSON.stringify(['iris', 'optifine']));
  }
  const res = await fetch(`${MODRINTH_API}/project/${encodeURIComponent(projectIdOrSlug)}/version?${qs}`, { headers: HEADERS });
  if (res.ok) {
    const list: any[] = await res.json();
    if (Array.isArray(list) && list.length > 0) {
      return list.find((v) => v.version_type === 'release') || list[0];
    }
  }
  if (tryVersions.length > 1) {
    const qs2 = new URLSearchParams();
    qs2.set('game_versions', JSON.stringify(tryVersions));
    if (projectType === 'shader') {
      qs2.set('loaders', JSON.stringify(['iris', 'optifine']));
    }
    const res2 = await fetch(`${MODRINTH_API}/project/${encodeURIComponent(projectIdOrSlug)}/version?${qs2}`, { headers: HEADERS });
    if (res2.ok) {
      const list2: any[] = await res2.json();
      if (Array.isArray(list2) && list2.length > 0) {
        return list2.find((v) => v.version_type === 'release') || list2[0];
      }
    }
  }
  return null;
}

export async function installModrinthProject(params: {
  projectIdOrSlug: string;
  projectType: ContentType;
  instanceDir: string;
  mcVersion: string;
  loader: string;
  crossMinor?: boolean;
  blacklist: BlacklistPayload;
  visited?: Set<string>;
}): Promise<{ installed: string[]; skipped?: string }> {
  const visited = params.visited || new Set<string>();
  const key = params.projectIdOrSlug.toLowerCase();
  if (visited.has(key)) return { installed: [] };
  visited.add(key);

  if (
    params.projectType === 'mod' &&
    params.blacklist.modIds.some((b) => b.toLowerCase() === key)
  ) {
    throw new Error(`'${params.projectIdOrSlug}' Moonweel güvenlik kuralları gereği yasaklıdır.`);
  }

  const ver = await getCompatibleVersion(
    params.projectIdOrSlug,
    params.mcVersion,
    params.loader,
    params.projectType,
    Boolean(params.crossMinor)
  );
  if (!ver) {
    return { installed: [], skipped: `${params.projectIdOrSlug} (${params.mcVersion} uyumlu sürüm yok)` };
  }
  const fileObj = (ver.files || []).find((f: any) => f.primary) || ver.files?.[0];
  if (!fileObj?.url || !fileObj?.filename) {
    return { installed: [], skipped: `${params.projectIdOrSlug} (dosya bulunamadı)` };
  }

  const targetDir = path.join(params.instanceDir, folderForContentType(params.projectType));
  fs.mkdirSync(targetDir, { recursive: true });
  const safeName = path.basename(fileObj.filename);
  const dest = path.join(targetDir, safeName);
  const installed: string[] = [];

  if (!fs.existsSync(dest)) {
    const dl = await fetch(fileObj.url, { headers: HEADERS });
    if (!dl.ok) throw new Error(`${safeName} indirilemedi (HTTP ${dl.status})`);
    const buf = Buffer.from(await dl.arrayBuffer());
    fs.writeFileSync(dest, buf);
    installed.push(safeName);
  }

  // Install required Modrinth dependencies for mods
  if (params.projectType === 'mod' && Array.isArray(ver.dependencies)) {
    for (const dep of ver.dependencies) {
      if (dep.dependency_type === 'required' && dep.project_id) {
        try {
          const sub = await installModrinthProject({
            projectIdOrSlug: dep.project_id,
            projectType: 'mod',
            instanceDir: params.instanceDir,
            mcVersion: params.mcVersion,
            loader: params.loader,
            blacklist: params.blacklist,
            visited
          });
          installed.push(...sub.installed);
        } catch {
          // Ignore single optional/missing dep resolution error
        }
      }
    }
  }
  return { installed };
}

export interface UpdateAvailable {
  filename: string;
  folder: string;
  currentSha1: string;
  newFilename: string;
  newVersion: string;
  downloadUrl: string;
}

export async function checkFolderUpdates(
  instanceDir: string,
  mcVersion: string,
  loader: string
): Promise<UpdateAvailable[]> {
  const modsDir = path.join(instanceDir, 'mods');
  if (!fs.existsSync(modsDir)) return [];
  const entries = fs.readdirSync(modsDir).filter((f) => f.endsWith('.jar') || f.endsWith('.jar.disabled'));
  if (entries.length === 0) return [];
  const hashToFile = new Map<string, string>();
  for (const f of entries) {
    const buf = fs.readFileSync(path.join(modsDir, f));
    const sha1 = crypto.createHash('sha1').update(buf).digest('hex');
    hashToFile.set(sha1, f);
  }
  const res = await fetch(`${MODRINTH_API}/version_files/update`, {
    method: 'POST',
    headers: { ...HEADERS, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      hashes: Array.from(hashToFile.keys()),
      algorithm: 'sha1',
      loaders: loader === 'vanilla' ? ['vanilla'] : [loader],
      game_versions: [mcVersion]
    })
  });
  if (!res.ok) return [];
  const map: Record<string, any> = await res.json();
  const updates: UpdateAvailable[] = [];
  for (const [oldHash, ver] of Object.entries(map)) {
    const file = (ver.files || []).find((f: any) => f.primary) || ver.files?.[0];
    if (!file || file.hashes?.sha1 === oldHash) continue;
    const orig = hashToFile.get(oldHash);
    if (!orig) continue;
    updates.push({
      filename: orig,
      folder: 'mods',
      currentSha1: oldHash,
      newFilename: path.basename(file.filename),
      newVersion: ver.version_number || 'yeni',
      downloadUrl: file.url
    });
  }
  return updates;
}
