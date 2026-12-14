// Minimal Cloudflare D1 binding on top of Node's built-in node:sqlite, so the
// Worker's real SQL (migrations included) runs in `npm test` with no packages.
// Implements what the Worker uses: prepare().bind().first()/all()/run() and batch().

import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

class Statement {
  constructor(db, sql, params = []) {
    this.db = db;
    this.sql = sql;
    this.params = params;
  }

  bind(...params) {
    for (const p of params) {
      if (p === undefined) throw new Error('D1_TYPE_ERROR: undefined is not a supported bind value');
      if (typeof p === 'boolean') throw new Error('D1_TYPE_ERROR: booleans must be bound as 0/1 in this adapter');
    }
    return new Statement(this.db, this.sql, params);
  }

  exec() {
    const stmt = this.db.prepare(this.sql);
    const rows = stmt.all(...this.params).map((r) => ({ ...r }));
    return rows;
  }

  async first(column) {
    const rows = this.exec();
    if (!rows.length) return null;
    return column ? rows[0][column] : rows[0];
  }

  async all() {
    return { success: true, results: this.exec(), meta: {} };
  }

  async run() {
    const results = this.exec();
    return { success: true, results, meta: { changes: this.db.prepare('SELECT changes() AS c').get().c } };
  }
}

export class D1Sqlite {
  constructor() {
    this.db = new DatabaseSync(':memory:');
    this.db.exec('PRAGMA foreign_keys = ON;'); // D1 enforces foreign keys by default
    this.queries = 0;
  }

  migrate(dir) {
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) {
      this.db.exec(fs.readFileSync(path.join(dir, f), 'utf8'));
    }
    return this;
  }

  prepare(sql) {
    this.queries += 1;
    return new Statement(this.db, sql);
  }

  /** Like D1: all statements in one transaction, rolled back on any error. */
  async batch(statements) {
    this.db.exec('BEGIN');
    try {
      const out = statements.map((s) => ({ success: true, results: s.exec(), meta: {} }));
      this.db.exec('COMMIT');
      return out;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  /** Test helper: synchronous query. */
  rows(sql, ...params) {
    return this.db.prepare(sql).all(...params).map((r) => ({ ...r }));
  }
}
