import Database from 'better-sqlite3'
import { app } from 'electron'
import { existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type {
  AppSettings,
  BackupSchedule,
  GameProfile,
  LicenseStatus,
  LogEntry,
  Risk,
  RoadmapStep,
  SnapshotInfo
} from '../shared/types'
import { ROADMAP_DEFINITION } from '../shared/constants'
import { getMachineIdentity } from './util/machine'

interface DbLogRow {
  id: number
  created_at: string
  action: string
  detail: string
  undo_json: string | null
  reverted: number
  risk: string | null
}

interface DbSnapshotRow {
  id: string
  label: string
  created_at: string
  path: string
  size_bytes: number
  contents_json: string
  kind: string
  restore_point_created: number
  notes_json?: string | null
}

interface DbRoadmapRow {
  step: string
  completed_at: string | null
}

export class AppDb {
  readonly db: Database.Database
  readonly file: string

  constructor() {
    const dir = app.getPath('userData')
    mkdirSync(dir, { recursive: true })
    this.file = join(dir, 'vex-opti.db')
    this.db = new Database(this.file)
    this.db.pragma('journal_mode = WAL')
    this.db.pragma('foreign_keys = ON')
    this.migrate()
    this.seed()
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        created_at TEXT NOT NULL,
        action TEXT NOT NULL,
        detail TEXT NOT NULL,
        undo_json TEXT,
        reverted INTEGER NOT NULL DEFAULT 0,
        risk TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_logs_created ON logs(created_at DESC);
      CREATE TABLE IF NOT EXISTS snapshots (
        id TEXT PRIMARY KEY,
        label TEXT NOT NULL,
        created_at TEXT NOT NULL,
        path TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        contents_json TEXT NOT NULL,
        kind TEXT NOT NULL,
        restore_point_created INTEGER NOT NULL DEFAULT 0,
        notes_json TEXT
      );
      CREATE TABLE IF NOT EXISTS roadmap (
        step TEXT PRIMARY KEY,
        completed_at TEXT
      );
      CREATE TABLE IF NOT EXISTS game_profiles (
        game_id TEXT PRIMARY KEY,
        profile_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS benchmark_captures (
        id TEXT PRIMARY KEY,
        captured_at TEXT NOT NULL,
        process_name TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );
    `)
    const columns = this.db.prepare('PRAGMA table_info(snapshots)').all() as { name: string }[]
    if (!columns.some((column) => column.name === 'notes_json')) {
      this.db.exec('ALTER TABLE snapshots ADD COLUMN notes_json TEXT')
    }
  }

  private seed(): void {
    const insertSetting = this.db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)')
    const settings: Record<string, string> = {
      username: 'Milos',
      selectedProfile: 'balanced',
      autostart: 'false',
      trayBehavior: 'minimize',
      updateChannel: 'stable',
      telemetryOptIn: 'false',
      logLevel: 'info',
      backupSchedule: JSON.stringify({
        enabled: false,
        frequency: 'daily',
        time: '03:00',
        retention: 5,
        lastRunAt: null
      }),
      benchmarkThresholds: JSON.stringify({
        onePercentLowMs: 8.4,
        pointOnePercentLowMs: 12,
        p99Ms: 10,
        p999Ms: 14
      })
    }
    for (const [key, value] of Object.entries(settings)) insertSetting.run(key, value)
    const insertRoadmap = this.db.prepare('INSERT OR IGNORE INTO roadmap (step, completed_at) VALUES (?, NULL)')
    for (const step of ROADMAP_DEFINITION) insertRoadmap.run(step.id)
  }

  getSetting(key: string): string | null {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
      | { value: string }
      | undefined
    return row?.value ?? null
  }

  getJsonSetting<T>(key: string, fallback: T): T {
    const raw = this.getSetting(key)
    if (!raw) return fallback
    try {
      return JSON.parse(raw) as T
    } catch {
      return fallback
    }
  }

  setSetting(key: string, value: string): void {
    this.db
      .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, value)
  }

  setJsonSetting(key: string, value: unknown): void {
    this.setSetting(key, JSON.stringify(value))
  }

  getUsername(): string {
    return this.getSetting('username') ?? 'Milos'
  }

  getSettings(defaultDataFolder: string): AppSettings {
    return {
      autostart: this.getSetting('autostart') === 'true',
      trayBehavior: (this.getSetting('trayBehavior') as AppSettings['trayBehavior']) ?? 'minimize',
      updateChannel: (this.getSetting('updateChannel') as AppSettings['updateChannel']) ?? 'stable',
      telemetryOptIn: this.getSetting('telemetryOptIn') === 'true',
      dataFolder: this.getSetting('dataFolder') ?? defaultDataFolder,
      logLevel: (this.getSetting('logLevel') as AppSettings['logLevel']) ?? 'info'
    }
  }

  addLog(action: string, detail: string, undo: unknown | null, risk: Risk | null = null): number {
    const info = this.db
      .prepare(
        'INSERT INTO logs (created_at, action, detail, undo_json, reverted, risk) VALUES (?, ?, ?, ?, 0, ?)'
      )
      .run(new Date().toISOString(), action, detail, undo === null ? null : JSON.stringify(undo), risk)
    return Number(info.lastInsertRowid)
  }

  listLogs(limit = 100): LogEntry[] {
    const rows = this.db
      .prepare('SELECT * FROM logs ORDER BY id DESC LIMIT ?')
      .all(Math.max(1, Math.min(limit, 500))) as DbLogRow[]
    return rows.map((row) => ({
      id: row.id,
      createdAt: row.created_at,
      action: row.action,
      detail: row.detail,
      reverted: row.reverted === 1,
      undoAvailable: Boolean(row.undo_json) && row.reverted === 0,
      risk: (row.risk as Risk | null) ?? null
    }))
  }

  getLog(id: number): (LogEntry & { undo: unknown | null }) | null {
    const row = this.db.prepare('SELECT * FROM logs WHERE id = ?').get(id) as DbLogRow | undefined
    if (!row) return null
    let undo: unknown | null = null
    if (row.undo_json) {
      try {
        undo = JSON.parse(row.undo_json)
      } catch {
        undo = null
      }
    }
    return {
      id: row.id,
      createdAt: row.created_at,
      action: row.action,
      detail: row.detail,
      reverted: row.reverted === 1,
      undoAvailable: Boolean(row.undo_json) && row.reverted === 0,
      risk: (row.risk as Risk | null) ?? null,
      undo
    }
  }

  markLogReverted(id: number): void {
    this.db.prepare('UPDATE logs SET reverted = 1 WHERE id = ?').run(id)
  }

  countAppliedTweaks(): number {
    const row = this.db
      .prepare("SELECT COUNT(*) AS count FROM logs WHERE action LIKE 'optimization.apply%' AND reverted = 0")
      .get() as { count: number }
    return row.count
  }

  saveSnapshot(info: SnapshotInfo, storagePath: string): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO snapshots
         (id, label, created_at, path, size_bytes, contents_json, kind, restore_point_created, notes_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        info.id,
        info.label,
        info.createdAt,
        storagePath,
        info.sizeBytes,
        JSON.stringify(info.contents),
        info.kind,
        info.restorePointCreated ? 1 : 0,
        JSON.stringify(info.notes ?? [])
      )
  }

  updateSnapshotSize(id: string, sizeBytes: number): void {
    this.db.prepare('UPDATE snapshots SET size_bytes = ? WHERE id = ?').run(sizeBytes, id)
  }

  listSnapshots(): SnapshotInfo[] {
    const rows = this.db.prepare('SELECT * FROM snapshots ORDER BY created_at DESC').all() as DbSnapshotRow[]
    return rows.map((row) => ({
      id: row.id,
      label: row.label,
      createdAt: row.created_at,
      sizeBytes: row.size_bytes,
      contents: parseStringArray(row.contents_json),
      kind: row.kind as SnapshotInfo['kind'],
      restorePointCreated: row.restore_point_created === 1,
      notes: parseStringArray(row.notes_json ?? '[]')
    }))
  }

  getSnapshot(id: string): (SnapshotInfo & { path: string }) | null {
    const row = this.db.prepare('SELECT * FROM snapshots WHERE id = ?').get(id) as DbSnapshotRow | undefined
    if (!row) return null
    return {
      id: row.id,
      label: row.label,
      createdAt: row.created_at,
      sizeBytes: row.size_bytes,
      contents: parseStringArray(row.contents_json),
      kind: row.kind as SnapshotInfo['kind'],
      restorePointCreated: row.restore_point_created === 1,
      notes: parseStringArray(row.notes_json ?? '[]'),
      path: row.path
    }
  }

  countSnapshots(): number {
    const row = this.db.prepare('SELECT COUNT(*) AS count FROM snapshots').get() as { count: number }
    return row.count
  }

  deleteSnapshot(id: string): void {
    this.db.prepare('DELETE FROM snapshots WHERE id = ?').run(id)
  }

  getRoadmap(): RoadmapStep[] {
    const rows = this.db.prepare('SELECT * FROM roadmap').all() as DbRoadmapRow[]
    const map = new Map(rows.map((row) => [row.step, row.completed_at]))
    return ROADMAP_DEFINITION.map((step) => ({
      ...step,
      completed: Boolean(map.get(step.id)),
      completedAt: map.get(step.id) ?? null
    }))
  }

  completeRoadmapStep(step: string): void {
    this.db
      .prepare('UPDATE roadmap SET completed_at = COALESCE(completed_at, ?) WHERE step = ?')
      .run(new Date().toISOString(), step)
  }

  getBackupSchedule(): BackupSchedule {
    return this.getJsonSetting<BackupSchedule>('backupSchedule', {
      enabled: false,
      frequency: 'daily',
      time: '03:00',
      retention: 5,
      lastRunAt: null
    })
  }

  setBackupSchedule(schedule: BackupSchedule): void {
    this.setJsonSetting('backupSchedule', schedule)
  }

  saveGameProfile(gameId: string, profile: GameProfile): void {
    this.db
      .prepare(
        `INSERT INTO game_profiles (game_id, profile_json, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(game_id) DO UPDATE SET profile_json = excluded.profile_json, updated_at = excluded.updated_at`
      )
      .run(gameId, JSON.stringify(profile), new Date().toISOString())
  }

  getGameProfile(gameId: string): GameProfile | null {
    const row = this.db.prepare('SELECT profile_json FROM game_profiles WHERE game_id = ?').get(gameId) as
      | { profile_json: string }
      | undefined
    if (!row) return null
    try {
      return JSON.parse(row.profile_json) as GameProfile
    } catch {
      return null
    }
  }

  getLicense(): LicenseStatus | null {
    return this.getJsonSetting<LicenseStatus | null>('license', null)
  }

  setLicense(license: LicenseStatus | null): void {
    if (license === null) {
      this.db.prepare("DELETE FROM settings WHERE key = 'license'").run()
    } else {
      this.setJsonSetting('license', license)
    }
  }

  close(): void {
    try {
      this.db.close()
    } catch {
      // Closing during process teardown is best-effort.
    }
  }
}

function parseStringArray(raw: string): string[] {
  try {
    const value = JSON.parse(raw) as unknown
    return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : []
  } catch {
    return []
  }
}

let instance: AppDb | null = null

export function getDb(): AppDb {
  if (!instance) instance = new AppDb()
  return instance
}

export function closeDb(): void {
  instance?.close()
  instance = null
}

export function ensureDirectory(path: string): void {
  if (!existsSync(dirname(path))) mkdirSync(dirname(path), { recursive: true })
}
