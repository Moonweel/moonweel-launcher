import crypto from 'node:crypto';
import os from 'node:os';
import { execFileSync } from 'node:child_process';

let cachedHwid: string | null = null;
let cachedBoardId: string | null = null;

function queryRegValue(keyPath: string, valueName: string): string {
  try {
    const out = execFileSync('reg.exe', ['query', keyPath, '/v', valueName], {
      encoding: 'utf8',
      timeout: 2500,
      windowsHide: true
    });
    const m = out.match(new RegExp(`${valueName}\\s+REG_\\w+\\s+([^\\r\\n]+)`, 'i'));
    return m ? m[1].trim() : '';
  } catch {
    return '';
  }
}

export function getMachineHwid(fallbackId: string): string {
  if (cachedHwid) return cachedHwid;
  const machineGuid = queryRegValue('HKLM\\SOFTWARE\\Microsoft\\Cryptography', 'MachineGuid');
  const cpu = os.cpus()[0]?.model?.trim() || 'cpu';
  const cores = String(os.cpus().length || 0);
  const seed = machineGuid ? `mw-win:${machineGuid}:${cpu}:${cores}` : `mw-fb:${fallbackId}:${cpu}:${cores}`;
  cachedHwid = crypto.createHash('sha256').update(seed).digest('hex');
  return cachedHwid;
}

/** Secondary hardware digest (HardwareConfig UUID + motherboard/BIOS identifiers) used alongside MachineGuid to resist HWID spoofing. */
export function getSecondaryBoardId(): string {
  if (cachedBoardId !== null) return cachedBoardId;
  const hwProfile = queryRegValue('HKLM\\SYSTEM\\HardwareConfig', 'LastConfig');
  const biosKey = 'HKLM\\HARDWARE\\DESCRIPTION\\System\\BIOS';
  const boardProd = queryRegValue(biosKey, 'BaseBoardProduct');
  const boardSer = queryRegValue(biosKey, 'BaseBoardSerialNumber');
  const sysProd = queryRegValue(biosKey, 'SystemProductName');
  const biosDate = queryRegValue(biosKey, 'BIOSReleaseDate');
  const parts = [hwProfile, boardProd, boardSer, sysProd, biosDate].map((s) => s.trim()).filter(Boolean);
  if (!hwProfile && parts.length < 2) {
    cachedBoardId = '';
    return cachedBoardId;
  }
  const seed = `mw-board:${parts.join('|')}:${os.totalmem()}`;
  cachedBoardId = crypto.createHash('sha256').update(seed).digest('hex');
  return cachedBoardId;
}
