import { Database } from 'bun:sqlite';
import { existsSync, mkdirSync, renameSync, rmdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { quantOf } from '#lib/quant.ts';
import { KINDS, seriesOf } from '#lib/classify.ts';

export const MODELS_DIR = process.env.MODELS_DIR ?? './data/models';
export const DB_PATH = process.env.DB_PATH ?? './data/booru.sqlite';

export type Model = {
	id: number;
	source: 'hf' | 'modelscope' | 'civitai' | 'url' | 'torrent' | 'local' | 'upload';
	ref: string;
	title: string;
	revision: string | null;
	dir: string; // relative to MODELS_DIR: <kind>/<series>/<family>/<variant>
	kind: string; // see KINDS
	family: string;
	series: string; // line of families: qwen -> qwen3-0.6b
	task: string | null; // text-generation, text-to-image, ...
	description: string | null;
	description_type: 'markdown' | 'html' | null;
	meta: string; // JSON: { license, base_model, images: [{file, nsfw}], trigger_words, ... }
	notes: string;
	tags: string; // space-separated, booru style
	nsfw: number;
	status: 'metadata' | 'picking' | 'downloading' | 'paused' | 'ready' | 'error';
	error: string | null;
	gid: string | null; // torrent only
	created_at: string;
};

export type File = {
	id: number;
	model_id: number;
	name: string; // path relative to model dir
	size: number;
	sha256: string | null;
	url: string | null;
	mirrors: string | null; // more URLs of the same file (newline-separated), from another site
	idx: number | null; // aria2 file index, torrent only
	quant: string;
	selected: number;
	gid: string | null;
	done_bytes: number;
	status: 'new' | 'downloading' | 'paused' | 'done' | 'error';
};

let db: Database | undefined;

export function getDb() {
	if (db) return db;
	mkdirSync(dirname(DB_PATH), { recursive: true });
	db = new Database(DB_PATH, { strict: true });
	db.exec(`
		PRAGMA journal_mode = WAL;
		PRAGMA foreign_keys = ON;
		CREATE TABLE IF NOT EXISTS models (
			id INTEGER PRIMARY KEY,
			source TEXT NOT NULL,
			ref TEXT NOT NULL,
			title TEXT NOT NULL,
			revision TEXT,
			dir TEXT NOT NULL UNIQUE,
			kind TEXT NOT NULL DEFAULT 'model',
			family TEXT NOT NULL DEFAULT 'misc',
			series TEXT NOT NULL DEFAULT '',
			task TEXT,
			description TEXT,
			description_type TEXT,
			meta TEXT NOT NULL DEFAULT '{}',
			notes TEXT NOT NULL DEFAULT '',
			tags TEXT NOT NULL DEFAULT '',
			nsfw INTEGER NOT NULL DEFAULT 0,
			status TEXT NOT NULL,
			error TEXT,
			gid TEXT,
			created_at TEXT NOT NULL DEFAULT (datetime('now'))
		);
		CREATE TABLE IF NOT EXISTS files (
			id INTEGER PRIMARY KEY,
			model_id INTEGER NOT NULL REFERENCES models(id) ON DELETE CASCADE,
			name TEXT NOT NULL,
			size INTEGER NOT NULL DEFAULT 0,
			sha256 TEXT,
			url TEXT,
			mirrors TEXT,
			idx INTEGER,
			quant TEXT NOT NULL,
			selected INTEGER NOT NULL DEFAULT 0,
			gid TEXT,
			done_bytes INTEGER NOT NULL DEFAULT 0,
			status TEXT NOT NULL DEFAULT 'new'
		);
		CREATE INDEX IF NOT EXISTS files_model ON files(model_id);
		CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
	`);
	// Databases made before kind/family/task existed
	const cols = (db.query('PRAGMA table_info(models)').all() as { name: string }[]).map((c) => c.name);
	if (!cols.includes('kind')) db.exec(`ALTER TABLE models ADD COLUMN kind TEXT NOT NULL DEFAULT 'model'; ALTER TABLE models ADD COLUMN family TEXT NOT NULL DEFAULT 'misc'; ALTER TABLE models ADD COLUMN task TEXT;`);
	if (!(db.query('PRAGMA table_info(files)').all() as { name: string }[]).some((c) => c.name === 'mirrors')) db.exec('ALTER TABLE files ADD COLUMN mirrors TEXT');
	if (!cols.includes('series')) {
		db.exec("ALTER TABLE models ADD COLUMN series TEXT NOT NULL DEFAULT ''");
		const set = db.query('UPDATE models SET series = ? WHERE id = ?');
		for (const m of db.query('SELECT id, family, meta FROM models').all() as { id: number; family: string; meta: string }[]) set.run(seriesOf(m.family, JSON.parse(m.meta).base_model), m.id);
	}
	moveToSeries(db);
	// Files grouped by older rules: all mmproj in one group, GGUF without a quant in "other"
	const fix = db.query('UPDATE files SET quant = ? WHERE id = ?');
	for (const f of db.query("SELECT id, name FROM files WHERE quant = 'mmproj' OR (quant = 'other' AND name LIKE '%.gguf')").all() as { id: number; name: string }[]) fix.run(quantOf(f.name), f.id);
	return db;
}

/**
 * Folders from before series: <kind>/<family>/<variant> -> <kind>/<series>/<family>/<variant>.
 * Runs on every start: a model that downloads or seeds now (aria2 writes to its path) moves on a later start.
 */
function moveToSeries(db: Database) {
	const set = db.query('UPDATE models SET dir = ? WHERE id = ?');
	const rows = db.query("SELECT id, dir, series FROM models WHERE status IN ('picking', 'ready') AND gid IS NULL").all() as { id: number; dir: string; series: string }[];
	for (const m of rows) {
		const [kind, family, variant, more] = m.dir.split('/');
		if (more !== undefined || !variant || !(KINDS as readonly string[]).includes(kind)) continue;
		const dir = `${kind}/${m.series}/${family}/${variant}`;
		const from = join(MODELS_DIR, m.dir);
		const to = join(MODELS_DIR, dir);
		if (existsSync(to) || db.query('SELECT 1 FROM models WHERE dir = ?').get(dir)) continue;
		if (existsSync(from)) {
			mkdirSync(dirname(to), { recursive: true });
			renameSync(from, to);
			try {
				rmdirSync(dirname(from)); // old family folder, if now empty
			} catch {}
		}
		set.run(dir, m.id);
	}
}

export const DEFAULT_SETTINGS = {
	seedRatio: 2,
	speedLimitMbit: 500,
	maxConcurrent: 3,
	nsfwMode: 'blur' as 'hide' | 'blur' | 'show'
};
export type Settings = typeof DEFAULT_SETTINGS;

export function getSettings(): Settings {
	const rows = getDb().query('SELECT key, value FROM settings').all() as { key: string; value: string }[];
	return { ...DEFAULT_SETTINGS, ...Object.fromEntries(rows.map((r) => [r.key, JSON.parse(r.value)])) };
}

export function saveSettings(s: Settings) {
	const q = getDb().query('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
	for (const [k, v] of Object.entries(s)) q.run(k, JSON.stringify(v));
}

export function getModel(id: number) {
	return getDb().query('SELECT * FROM models WHERE id = ?').get(id) as Model | null;
}

export function getFiles(modelId: number) {
	return getDb().query('SELECT * FROM files WHERE model_id = ? ORDER BY quant, name').all(modelId) as File[];
}
