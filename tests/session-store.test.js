const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { DatabaseSync } = require('node:sqlite');
const createSQLiteSessionStore = require('../lib/sqlite-session-store');

const SQLiteSessionStore = createSQLiteSessionStore(EventEmitter);

function call(store, method, ...args) {
  return new Promise((resolve, reject) => {
    store[method](...args, (error, result) => error ? reject(error) : resolve(result));
  });
}

test('SQLite session store persists, reads, touches and destroys sessions', async () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE sessions (sid TEXT PRIMARY KEY, expires INTEGER NOT NULL, sess TEXT NOT NULL)');
  const store = new SQLiteSessionStore(db);
  try {
    const session = { admin: 'reviewer', csrfToken: 'csrf-test', cookie: { maxAge: 60_000, expires: new Date(Date.now() + 60_000) } };
    await call(store, 'set', 'session-1', session);
    const loaded = await call(store, 'get', 'session-1');
    assert.equal(loaded.admin, 'reviewer');
    assert.equal(loaded.csrfToken, 'csrf-test');
    assert.equal(await call(store, 'length'), 1);

    const extended = { ...session, csrfToken: 'csrf-rotated', cookie: { maxAge: 120_000, expires: new Date(Date.now() + 120_000) } };
    await call(store, 'touch', 'session-1', extended);
    assert.equal((await call(store, 'get', 'session-1')).csrfToken, 'csrf-rotated');

    await call(store, 'destroy', 'session-1');
    assert.equal(await call(store, 'get', 'session-1'), null);
    assert.equal(await call(store, 'length'), 0);
  } finally {
    db.close();
  }
});

test('SQLite session store discards expired sessions', async () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE sessions (sid TEXT PRIMARY KEY, expires INTEGER NOT NULL, sess TEXT NOT NULL)');
  const store = new SQLiteSessionStore(db);
  try {
    db.prepare('INSERT INTO sessions(sid,expires,sess) VALUES(?,?,?)').run('expired', Date.now() - 1000, JSON.stringify({ admin: 'old' }));
    assert.equal(await call(store, 'get', 'expired'), null);
    assert.equal(await call(store, 'length'), 0);
  } finally {
    db.close();
  }
});
