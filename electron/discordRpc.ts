import net from 'node:net';
import crypto from 'node:crypto';

const OP_HANDSHAKE = 0;
const OP_FRAME = 1;
const OP_CLOSE = 2;
const OP_PING = 3;
const OP_PONG = 4;
const DISCORD_ID_RE = /^\d{17,22}$/;

export interface DiscordPresencePayload {
  details: string;
  state: string;
  startTimestamp?: number;
  largeImageUrl?: string;
  largeImageText?: string;
  smallImageUrl?: string;
  smallImageText?: string;
  buttons?: { label: string; url: string }[];
}

export interface DiscordRpcStatus {
  enabled: boolean;
  configured: boolean;
  connected: boolean;
  appId: string;
  error: string;
}

function encodeFrame(op: number, payload: unknown): Buffer {
  const data = Buffer.from(JSON.stringify(payload), 'utf8');
  const out = Buffer.allocUnsafe(8 + data.length);
  out.writeInt32LE(op, 0);
  out.writeInt32LE(data.length, 4);
  data.copy(out, 8);
  return out;
}

class DiscordRpcClient {
  private socket: net.Socket | null = null;
  private ready = false;
  private connecting = false;
  private enabled = true;
  private appId = '';
  private lastError = '';
  private latestPresence: DiscordPresencePayload | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private rxBuf = Buffer.alloc(0);

  getStatus(): DiscordRpcStatus {
    return {
      enabled: this.enabled,
      configured: DISCORD_ID_RE.test(this.appId),
      connected: this.ready && Boolean(this.socket && !this.socket.destroyed),
      appId: this.appId,
      error: this.lastError
    };
  }

  configure(enabled: boolean, rawAppId: string): void {
    const cleanId = DISCORD_ID_RE.test(String(rawAppId || '').trim()) ? String(rawAppId).trim() : '';
    const changed = this.enabled !== enabled || this.appId !== cleanId;
    this.enabled = enabled;
    this.appId = cleanId;
    if (!this.enabled || !this.appId) {
      this.disconnect(true);
      this.lastError = '';
      return;
    }
    if (changed) {
      this.disconnect(false);
    }
    if (!this.ready && !this.connecting) {
      this.connect().catch(() => {});
    }
    this.ensureTimer();
  }

  setPresence(p: DiscordPresencePayload): void {
    this.latestPresence = p;
    if (!this.enabled || !this.appId) return;
    if (this.ready && this.socket && !this.socket.destroyed) {
      this.sendActivity(p);
    } else if (!this.connecting) {
      this.connect().catch(() => {});
    }
  }

  private ensureTimer(): void {
    if (this.reconnectTimer) return;
    this.reconnectTimer = setInterval(() => {
      if (!this.enabled || !this.appId) return;
      if (!this.ready && !this.connecting) {
        this.connect().catch(() => {});
      }
    }, 20000);
  }

  private async connect(): Promise<void> {
    if (this.connecting || !this.enabled || !this.appId) return;
    this.connecting = true;
    try {
      for (let i = 0; i < 10; i++) {
        const pipePath = process.platform === 'win32'
          ? `\\\\.\\pipe\\discord-ipc-${i}`
          : `${process.env.XDG_RUNTIME_DIR || '/tmp'}/discord-ipc-${i}`;
        const sock = await this.tryPipe(pipePath);
        if (sock) {
          this.attachSocket(sock);
          return;
        }
      }
      this.lastError = 'Discord masaüstü uygulaması bulunamadı.';
    } finally {
      this.connecting = false;
    }
  }

  private tryPipe(pipePath: string): Promise<net.Socket | null> {
    return new Promise((resolve) => {
      let settled = false;
      const done = (val: net.Socket | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(val);
      };
      const sock = net.createConnection(pipePath);
      const timer = setTimeout(() => {
        try { sock.destroy(); } catch {}
        done(null);
      }, 600);
      sock.once('connect', () => {
        sock.removeAllListeners('error');
        done(sock);
      });
      sock.once('error', () => {
        try { sock.destroy(); } catch {}
        done(null);
      });
    });
  }

  private attachSocket(sock: net.Socket): void {
    this.socket = sock;
    this.ready = false;
    this.rxBuf = Buffer.alloc(0);
    this.lastError = '';

    sock.on('data', (chunk) => {
      this.rxBuf = Buffer.concat([this.rxBuf, chunk]);
      while (this.rxBuf.length >= 8) {
        const op = this.rxBuf.readInt32LE(0);
        const len = this.rxBuf.readInt32LE(4);
        if (len < 0 || len > 512 * 1024) {
          this.disconnect(false);
          return;
        }
        if (this.rxBuf.length < 8 + len) break;
        const bodyRaw = this.rxBuf.subarray(8, 8 + len).toString('utf8');
        this.rxBuf = this.rxBuf.subarray(8 + len);
        let msg: any = null;
        try { msg = JSON.parse(bodyRaw); } catch {}

        if (op === OP_PING) {
          try { sock.write(encodeFrame(OP_PONG, msg || {})); } catch {}
        } else if (op === OP_CLOSE) {
          this.lastError = msg?.message ? String(msg.message) : 'Discord bağlantıyı kapattı.';
          this.disconnect(false);
          return;
        } else if (op === OP_FRAME && msg) {
          if (msg.evt === 'READY') {
            this.ready = true;
            this.lastError = '';
            if (this.latestPresence) this.sendActivity(this.latestPresence);
          } else if (msg.evt === 'ERROR') {
            this.lastError = String(msg?.data?.message || 'Discord RPC hatası.');
          }
        }
      }
    });

    sock.on('error', () => {
      this.ready = false;
    });
    sock.on('close', () => {
      if (this.socket === sock) {
        this.socket = null;
        this.ready = false;
      }
    });

    try {
      sock.write(encodeFrame(OP_HANDSHAKE, { v: 1, client_id: this.appId }));
    } catch {
      this.disconnect(false);
    }
  }

  private sendActivity(p: DiscordPresencePayload): void {
    if (!this.socket || this.socket.destroyed || !this.ready) return;
    const activity: Record<string, unknown> = {
      type: 0,
      details: p.details.slice(0, 120),
      state: p.state.slice(0, 120),
      instance: false
    };
    if (p.startTimestamp) {
      activity.timestamps = { start: Math.floor(p.startTimestamp) };
    }
    if (p.largeImageUrl) {
      activity.assets = {
        large_image: p.largeImageUrl,
        large_text: (p.largeImageText || 'Moonweel Launcher').slice(0, 120),
        ...(p.smallImageUrl ? { small_image: p.smallImageUrl, small_text: (p.smallImageText || '').slice(0, 120) } : {})
      };
    }
    if (Array.isArray(p.buttons) && p.buttons.length > 0) {
      activity.buttons = p.buttons.slice(0, 2).map((b) => ({
        label: b.label.slice(0, 32),
        url: b.url
      }));
    }
    const frame = encodeFrame(OP_FRAME, {
      cmd: 'SET_ACTIVITY',
      args: { pid: process.pid, activity },
      nonce: crypto.randomUUID()
    });
    try {
      this.socket.write(frame);
    } catch {}
  }

  disconnect(clearFirst = false): void {
    if (clearFirst && this.socket && !this.socket.destroyed && this.ready) {
      try {
        this.socket.write(
          encodeFrame(OP_FRAME, {
            cmd: 'SET_ACTIVITY',
            args: { pid: process.pid, activity: null },
            nonce: crypto.randomUUID()
          })
        );
      } catch {}
    }
    if (this.socket) {
      try { this.socket.end(); this.socket.destroy(); } catch {}
      this.socket = null;
    }
    this.ready = false;
  }

  shutdown(): void {
    if (this.reconnectTimer) {
      clearInterval(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.disconnect(true);
  }
}

export const discordRpc = new DiscordRpcClient();
