// Call recordings are kept for RECORDING_KEEP_DAYS (default 7) and then removed, with the call row's
// link to them, so the panel never offers a recording that is gone. Runs at start and every hour.
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import { env } from './env';
import { PrismaService } from './prisma.service';

/** Folders under the monitor spool that hold call audio (calls, voicemail, survey messages). */
export const RECORDING_DIRS = ['cc', 'cc-vm', 'cc-svc'];

export function recordingKeepDays(raw = process.env.RECORDING_KEEP_DAYS): number {
  const n = Math.floor(Number(raw));
  return Number.isFinite(n) && n >= 1 ? n : 7;
}

/** Audio files in `dirs` last written before `cutoffMs`. */
export function expiredRecordingFiles(root: string, cutoffMs: number, dirs = RECORDING_DIRS): string[] {
  const out: string[] = [];
  for (const d of dirs) {
    const dir = path.join(root, d);
    let names: string[] = [];
    try { names = fs.readdirSync(dir); } catch { continue; }
    for (const n of names) {
      const f = path.join(dir, n);
      try {
        const st = fs.statSync(f);
        if (st.isFile() && st.mtimeMs < cutoffMs) out.push(f);
      } catch { /* vanished meanwhile */ }
    }
  }
  return out;
}

@Injectable()
export class RecordingRetentionService implements OnModuleInit {
  private log = new Logger('RecordingRetention');
  private running = false;

  constructor(private db: PrismaService) {}

  onModuleInit() {
    setTimeout(() => this.run().catch(e => this.log.warn(e.message)), 60e3);
    setInterval(() => this.run().catch(e => this.log.warn(e.message)), 3600e3);
  }

  async run(now = Date.now()) {
    if (this.running) return { files: 0, calls: 0 };
    this.running = true;
    try {
      const days = recordingKeepDays();
      const cutoff = now - days * 86400e3;
      let files = 0;
      for (const f of expiredRecordingFiles(env.monitorDir, cutoff)) {
        try { fs.rmSync(f, { force: true }); files++; } catch (e: any) { this.log.warn(`${f}: ${e.message}`); }
      }
      // Drop the link for every call whose recording is past retention or no longer on disk.
      const rows = await this.db.call.findMany({ where: { recPath: { not: null }, NOT: { recPath: 'demo' } }, select: { id: true, recPath: true, startedAt: true } });
      const gone = rows.filter(r => r.startedAt.getTime() < cutoff || !fs.existsSync(r.recPath!)).map(r => r.id);
      for (let i = 0; i < gone.length; i += 500) {
        await this.db.call.updateMany({ where: { id: { in: gone.slice(i, i + 500) } }, data: { recPath: null } });
      }
      if (files || gone.length) this.log.log(`removed ${files} recording files older than ${days} days; unlinked ${gone.length} calls`);
      return { files, calls: gone.length };
    } finally {
      this.running = false;
    }
  }
}
