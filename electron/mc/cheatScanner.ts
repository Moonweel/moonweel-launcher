import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import AdmZip from 'adm-zip';
import { BlacklistPayload } from '../apiClient';

export interface BlockedModHit {
  filename: string;
  modId: string;
  modName: string;
  reason: string;
}

export interface ModScanResult {
  clean: boolean;
  modCount: number;
  modsHash: string;
  hits: BlockedModHit[];
}

export interface ParsedModMeta {
  modId: string;
  name: string;
  version: string;
  author: string;
  description: string;
  iconDataUrl: string | null;
  entrypoints: string[];
}

export function parseModJarMeta(filePath: string): ParsedModMeta | null {
  try {
    const zip = new AdmZip(filePath);
    const fmj = zip.getEntry('fabric.mod.json');
    if (fmj) {
      const json = JSON.parse(fmj.getData().toString('utf8'));
      const entrypoints: string[] = [];
      if (json.entrypoints && typeof json.entrypoints === 'object') {
        for (const list of Object.values(json.entrypoints)) {
          if (Array.isArray(list)) {
            for (const item of list) {
              if (typeof item === 'string') entrypoints.push(item);
              else if (item && typeof item === 'object' && typeof (item as any).value === 'string') {
                entrypoints.push((item as any).value);
              }
            }
          }
        }
      }
      let author = '';
      if (Array.isArray(json.authors) && json.authors.length > 0) {
        const first = json.authors[0];
        author = typeof first === 'string' ? first : first?.name || '';
      }
      let iconDataUrl: string | null = null;
      if (typeof json.icon === 'string') {
        const iconEntry = zip.getEntry(json.icon.replace(/^\//, ''));
        if (iconEntry && iconEntry.header.size <= 256 * 1024) {
          iconDataUrl = `data:image/png;base64,${iconEntry.getData().toString('base64')}`;
        }
      }
      return {
        modId: String(json.id || '').toLowerCase(),
        name: String(json.name || json.id || path.basename(filePath)),
        version: String(json.version || '?'),
        author,
        description: String(json.description || ''),
        iconDataUrl,
        entrypoints
      };
    }

    // NeoForge / Forge mods.toml basic parse
    const tomlEntry = zip.getEntry('META-INF/neoforge.mods.toml') || zip.getEntry('META-INF/mods.toml');
    if (tomlEntry) {
      const txt = tomlEntry.getData().toString('utf8');
      const idM = txt.match(/modId\s*=\s*"([^"]+)"/);
      const nameM = txt.match(/displayName\s*=\s*"([^"]+)"/);
      const verM = txt.match(/version\s*=\s*"([^"]+)"/);
      const authM = txt.match(/authors\s*=\s*"([^"]+)"/);
      return {
        modId: (idM?.[1] || '').toLowerCase(),
        name: nameM?.[1] || idM?.[1] || path.basename(filePath),
        version: verM?.[1] || '?',
        author: authM?.[1] || '',
        description: '',
        iconDataUrl: null,
        entrypoints: []
      };
    }
  } catch {
    // Non-standard archive
  }
  return null;
}

export function checkSingleMod(filename: string, meta: ParsedModMeta | null, bl: BlacklistPayload): BlockedModHit | null {
  const lowerFile = filename.toLowerCase();
  const idSet = new Set(bl.modIds.map((s) => s.toLowerCase()));
  if (meta?.modId && idSet.has(meta.modId)) {
    return {
      filename,
      modId: meta.modId,
      modName: meta.name || filename,
      reason: `Yasaklı mod kimliği: ${meta.modId}`
    };
  }
  if (meta?.entrypoints) {
    for (const ep of meta.entrypoints) {
      const lep = ep.toLowerCase();
      for (const pre of bl.entrypointPrefixes) {
        if (lep.startsWith(pre.toLowerCase())) {
          return {
            filename,
            modId: meta.modId || 'unknown',
            modName: meta.name || filename,
            reason: `Yasaklı sınıf imzası: ${pre}`
          };
        }
      }
    }
  }
  for (const tok of bl.filenameTokens) {
    if (lowerFile.includes(tok.toLowerCase())) {
      return {
        filename,
        modId: meta?.modId || tok,
        modName: meta?.name || filename,
        reason: `Yasaklı dosya adı eşleşmesi: ${tok}`
      };
    }
  }
  return null;
}

export function scanModsFolder(instanceDir: string, bl: BlacklistPayload): ModScanResult {
  const modsDir = path.join(instanceDir, 'mods');
  if (!fs.existsSync(modsDir)) {
    return { clean: true, modCount: 0, modsHash: 'empty', hits: [] };
  }
  const files = fs.readdirSync(modsDir).filter((f) => f.toLowerCase().endsWith('.jar')).sort();
  const hits: BlockedModHit[] = [];
  const digest = crypto.createHash('sha256');
  for (const file of files) {
    const full = path.join(modsDir, file);
    try {
      const buf = fs.readFileSync(full);
      const fh = crypto.createHash('sha1').update(buf).digest('hex');
      digest.update(`${file}:${fh};`);
      const meta = parseModJarMeta(full);
      const hit = checkSingleMod(file, meta, bl);
      if (hit) hits.push(hit);
    } catch {
      // Skip unreadable entry
    }
  }
  return {
    clean: hits.length === 0,
    modCount: files.length,
    modsHash: digest.digest('hex'),
    hits
  };
}
