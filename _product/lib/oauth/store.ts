import { createHash, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { Adapter, AdapterPayload } from 'oidc-provider';

const now = () => Math.floor(Date.now() / 1000);
const digest = (id: string) => createHash('sha256').update(id).digest('hex');

export function openOAuthStore(path: string) {
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS models (
      model TEXT NOT NULL, id TEXT NOT NULL, payload TEXT NOT NULL,
      expiry INTEGER, uid TEXT, user_code TEXT, grant_id TEXT,
      PRIMARY KEY (model, id)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS model_uid ON models (model, uid);
    CREATE INDEX IF NOT EXISTS model_user_code ON models (model, user_code);
    CREATE INDEX IF NOT EXISTS model_grant ON models (model, grant_id);
    CREATE INDEX IF NOT EXISTS model_expiry ON models (expiry);
    CREATE TABLE IF NOT EXISTS secrets (name TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
  `);

  function secret(name: string, create = () => randomBytes(32).toString('base64url')) {
    const existing = db.prepare('SELECT value FROM secrets WHERE name = ?').get(name);
    if (existing) return existing.value as string;
    const value = create();
    db.prepare('INSERT INTO secrets VALUES (?, ?)').run(name, value);
    return value;
  }

  const read = db.prepare('SELECT payload FROM models WHERE model = ? AND id = ? AND (expiry IS NULL OR expiry > ?)');
  const readUid = db.prepare('SELECT payload FROM models WHERE model = ? AND uid = ? AND expiry > ?');
  const readUserCode = db.prepare('SELECT payload FROM models WHERE model = ? AND user_code = ? AND expiry > ?');
  const upsert = db.prepare('INSERT OR REPLACE INTO models VALUES (?, ?, ?, ?, ?, ?, ?)');
  const remove = db.prepare('DELETE FROM models WHERE model = ? AND id = ?');
  const consume = db.prepare(`UPDATE models SET payload = json_set(payload, '$.consumed', ?)
    WHERE model = ? AND id = ? AND expiry > ? AND json_extract(payload, '$.consumed') IS NULL`);
  const removeGrantTokens = db.prepare('DELETE FROM models WHERE model = ? AND grant_id = ?');
  const expired = db.prepare('DELETE FROM models WHERE expiry <= ?');

  function decode(row: Record<string, unknown> | undefined): AdapterPayload | undefined {
    return row && JSON.parse(row.payload as string);
  }

  function adapter(model: string): Adapter {
    const hideId = ['AccessToken', 'RefreshToken', 'AuthorizationCode', 'RegistrationAccessToken'].includes(model);
    const key = (id: string) => hideId ? digest(id) : id;
    return {
      async upsert(id, payload, expiresIn) {
        const stored = { ...payload };
        if (hideId) delete stored.jti;
        upsert.run(model, key(id), JSON.stringify(stored), expiresIn === undefined ? null : now() + expiresIn,
          payload.uid ?? null, payload.userCode ?? null, payload.grantId ?? null);
      },
      async find(id) {
        const payload = decode(read.get(model, key(id), now()));
        if (payload && hideId) payload.jti = id;
        return payload;
      },
      async findByUid(uid) { return decode(readUid.get(model, uid, now())); },
      async findByUserCode(userCode) { return decode(readUserCode.get(model, userCode, now())); },
      async consume(id) {
        if (consume.run(now(), model, key(id), now()).changes !== 1) {
          const { errors } = await import('oidc-provider');
          throw new errors.InvalidGrant('Credential already consumed or expired.');
        }
      },
      async destroy(id) { remove.run(model, key(id)); },
      async revokeByGrantId(grantId) { removeGrantTokens.run(model, grantId); },
    };
  }

  function listGrants(uid: string) {
    return db.prepare(`SELECT id, payload FROM models
      WHERE model = 'Grant' AND expiry > ? AND json_extract(payload, '$.accountId') = ?
      ORDER BY json_extract(payload, '$.iat') DESC`).all(now(), uid).map(row => ({
        id: row.id as string,
        payload: decode(row)!,
      }));
  }

  function revokeGrants(uid: string, id?: string) {
    const ids = listGrants(uid).map(grant => grant.id).filter(grantId => id === undefined || grantId === id);
    db.exec('BEGIN');
    try {
      const deleteTokens = db.prepare('DELETE FROM models WHERE grant_id = ?');
      for (const grantId of ids) {
        remove.run('Grant', grantId);
        deleteTokens.run(grantId);
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  return { adapter, secret, listGrants, revokeGrants, prune: () => expired.run(now()), close: () => db.close() };
}
