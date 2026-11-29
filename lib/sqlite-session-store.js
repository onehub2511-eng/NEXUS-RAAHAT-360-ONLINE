'use strict';

/**
 * Minimal persistent express-session store backed by the app's existing
 * better-sqlite3 connection. This avoids a second SQLite driver and ensures
 * session records share the same durable database/backup lifecycle.
 */
function createSQLiteSessionStore(StoreBase) {
  if (typeof StoreBase !== 'function') throw new TypeError('An express-session Store base class is required.');

  return class SQLiteSessionStore extends StoreBase {
  constructor(db) {
    super();
    if (!db || typeof db.prepare !== 'function') {
      throw new TypeError('SQLiteSessionStore requires a better-sqlite3 database connection.');
    }

    this.db = db;
    this.readStatement = db.prepare('SELECT sess, expires FROM sessions WHERE sid = ?');
    this.upsertStatement = db.prepare(`
      INSERT INTO sessions (sid, expires, sess)
      VALUES (?, ?, ?)
      ON CONFLICT(sid) DO UPDATE SET
        expires = excluded.expires,
        sess = excluded.sess
    `);
    this.deleteStatement = db.prepare('DELETE FROM sessions WHERE sid = ?');
    this.deleteExpiredStatement = db.prepare('DELETE FROM sessions WHERE expires <= ?');
  }

  get(sid, callback) {
    try {
      const row = this.readStatement.get(sid);
      if (!row) return callback(null, null);
      if (row.expires <= Date.now()) {
        this.deleteStatement.run(sid);
        return callback(null, null);
      }
      return callback(null, JSON.parse(row.sess));
    } catch (error) {
      return callback(error);
    }
  }

  set(sid, sess, callback) {
    try {
      const expiresAt = sess && sess.cookie && sess.cookie.expires
        ? new Date(sess.cookie.expires).getTime()
        : Date.now() + (Number(sess && sess.cookie && sess.cookie.maxAge) || 6 * 60 * 60 * 1000);
      if (!Number.isFinite(expiresAt)) throw new Error('Session expiry is invalid.');
      this.upsertStatement.run(sid, expiresAt, JSON.stringify(sess));
      // Opportunistic cleanup; this table is expected to remain small.
      this.deleteExpiredStatement.run(Date.now());
      if (callback) callback(null);
    } catch (error) {
      if (callback) callback(error);
    }
  }

  destroy(sid, callback) {
    try {
      this.deleteStatement.run(sid);
      if (callback) callback(null);
    } catch (error) {
      if (callback) callback(error);
    }
  }

  touch(sid, sess, callback) {
    // Persist the refreshed expiry and cookie data using the same safe upsert.
    this.set(sid, sess, callback);
  }

  clear(callback) {
    try {
      this.db.prepare('DELETE FROM sessions').run();
      if (callback) callback(null);
    } catch (error) {
      if (callback) callback(error);
    }
  }

  length(callback) {
    try {
      const row = this.db.prepare('SELECT COUNT(*) AS count FROM sessions WHERE expires > ?').get(Date.now());
      callback(null, row.count);
    } catch (error) {
      callback(error);
    }
  }
  };
}

module.exports = createSQLiteSessionStore;
