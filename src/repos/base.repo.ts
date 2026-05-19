import _ from 'lodash';
import type { Db } from '../db/connection';

export interface QueryOptions {
  limit?: number;
  offset?: number;
  orderBy?: string;
  orderDir?: 'ASC' | 'DESC';
}

interface ExecuteResult {
  changes: number;
  lastInsertRowid: number | bigint;
}

/**
 * BaseRepo<T>
 *
 * Consistent async CRUD primitives across every repo.
 *
 * Why async even though better-sqlite3 is sync:
 *   The contract is what every caller sees. If we ever swap SQLite for an
 *   async driver (pg, mysql2), the BaseRepo internals change but no caller
 *   needs touching. The sync->async wrapping is a single Promise.resolve.
 *
 * Subclasses use the CRUD methods directly for common cases, and the
 * `raw` / `rawOne` / `execute` escape hatches for domain-specific SQL
 * (claims, joins, RETURNING, etc.).
 *
 * Limitation called out in DECISIONS.md: this is NOT a query builder.
 * Subclasses still hold SQLite-flavored SQL. Full DB-portability would
 * need Knex/Kysely; that's out of scope.
 */
export class BaseRepo<T extends object> {
  constructor(
    protected readonly db: Db,
    protected readonly tableName: string,
    protected readonly idColumn: string = 'id',
  ) {}

  // ───────────────────────── Reads ─────────────────────────

  async findById(id: string | number): Promise<T | null> {
    const row = this.db
      .prepare(`SELECT * FROM ${this.tableName} WHERE ${this.idColumn} = ? LIMIT 1`)
      .get(id) as T | undefined;
    return Promise.resolve(row ?? null);
  }

  async findOne(where: Partial<T>): Promise<T | null> {
    const { sql, params } = this.buildWhere(where);
    const row = this.db
      .prepare(`SELECT * FROM ${this.tableName} ${sql} LIMIT 1`)
      .get(...params) as T | undefined;
    return Promise.resolve(row ?? null);
  }

  async findMany(where: Partial<T> = {}, opts: QueryOptions = {}): Promise<T[]> {
    const { sql: whereSql, params } = this.buildWhere(where);
    const orderSql = opts.orderBy
      ? `ORDER BY ${opts.orderBy} ${opts.orderDir ?? 'ASC'}`
      : '';
    const limitSql = opts.limit !== undefined ? `LIMIT ${opts.limit}` : '';
    const offsetSql = opts.offset !== undefined ? `OFFSET ${opts.offset}` : '';

    const rows = this.db
      .prepare(
        `SELECT * FROM ${this.tableName} ${whereSql} ${orderSql} ${limitSql} ${offsetSql}`.trim(),
      )
      .all(...params) as T[];
    return Promise.resolve(rows);
  }

  // ───────────────────────── Writes ─────────────────────────

  async insert(row: Partial<T>): Promise<T> {
    const keys = Object.keys(row);
    if (keys.length === 0) throw new Error('insert: empty row');
    const cols = keys.join(', ');
    const placeholders = keys.map(() => '?').join(', ');
    const values = keys.map((k) => (row as Record<string, unknown>)[k]);

    const stmt = this.db.prepare(
      `INSERT INTO ${this.tableName} (${cols}) VALUES (${placeholders})`,
    );
    const result = stmt.run(...(values as never[]));

    // For tables with explicit string ids (events, deliveries), the id is in `row`.
    // For autoincrement integer ids (subscriptions, delivery_attempts), use lastInsertRowid.
    const idValue =
      (row as Record<string, unknown>)[this.idColumn] ?? result.lastInsertRowid;
    const inserted = await this.findById(idValue as string | number);
    if (!inserted) throw new Error(`insert succeeded but row not found: ${String(idValue)}`);
    return inserted;
  }

  async update(id: string | number, patch: Partial<T>): Promise<T | null> {
    const keys = Object.keys(patch);
    if (keys.length === 0) return this.findById(id);

    const setSql = keys.map((k) => `${k} = ?`).join(', ');
    const values = keys.map((k) => (patch as Record<string, unknown>)[k]);

    const stmt = this.db.prepare(
      `UPDATE ${this.tableName} SET ${setSql}, updated_at = datetime('now')
       WHERE ${this.idColumn} = ?`,
    );
    const result = stmt.run(...(values as never[]), id);
    if (result.changes === 0) return null;
    return this.findById(id);
  }

  async delete(id: string | number): Promise<boolean> {
    const result = this.db
      .prepare(`DELETE FROM ${this.tableName} WHERE ${this.idColumn} = ?`)
      .run(id);
    return Promise.resolve(result.changes > 0);
  }

  // ───────────────── Escape hatches (subclass-only) ─────────────────

  protected async raw<R = T>(sql: string, params: unknown[] = []): Promise<R[]> {
    const rows = this.db.prepare(sql).all(...(params as never[])) as R[];
    return Promise.resolve(rows);
  }

  protected async rawOne<R = T>(sql: string, params: unknown[] = []): Promise<R | null> {
    const row = this.db.prepare(sql).get(...(params as never[])) as R | undefined;
    return Promise.resolve(row ?? null);
  }

  protected async execute(sql: string, params: unknown[] = []): Promise<ExecuteResult> {
    const r = this.db.prepare(sql).run(...(params as never[]));
    return Promise.resolve({ changes: r.changes, lastInsertRowid: r.lastInsertRowid });
  }

  // ───────────────────────── Helpers ─────────────────────────

  private buildWhere(where: Partial<T>): { sql: string; params: unknown[] } {
    const keys = Object.keys(where).filter((k) => !_.isUndefined((where as Record<string, unknown>)[k]));
    if (keys.length === 0) return { sql: '', params: [] };
    const clauses = keys.map((k) => `${k} = ?`).join(' AND ');
    const params = keys.map((k) => (where as Record<string, unknown>)[k]);
    return { sql: `WHERE ${clauses}`, params };
  }
}
