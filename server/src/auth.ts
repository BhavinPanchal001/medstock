import { createHash, scrypt, randomBytes, timingSafeEqual, randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import { check, list, one, save, store, transaction, type Db, type Tables } from './db.ts';
import type pg from 'pg';
import * as s from './schema.ts';

const derive = promisify(scrypt);
export const digest = (value: string) => createHash('sha256').update(value).digest('hex');
export type Permission = keyof Tables['staff']['permissions'] | 'owner';
export function permit(actor: Tables['staff'], ...keys: Permission[]) {
  check(
    actor.role === 'owner' || keys.some((k) => k !== 'owner' && actor.permissions[k]),
    'Permission required',
    403,
  );
}
async function hash(secret: string, salt = randomBytes(16).toString('hex')) {
  return salt + ':' + ((await derive(secret, salt, 64)) as Buffer).toString('hex');
}
export async function setup(pool: pg.Pool, env: NodeJS.ProcessEnv = process.env) {
  await transaction(pool, true, async (db) => {
    await store(db, true);
    if ((await db.query('SELECT 1 FROM staff LIMIT 1')).rowCount) return;
    check(
      s.phone.safeParse(env.OWNER_PHONE).success && s.password.safeParse(env.OWNER_PASSWORD).success,
      'Set OWNER_PHONE (digits) and OWNER_PASSWORD (12–128 characters) before first start',
    );
    await editStaff(
      db,
      s.staff.parse({
        phone: env.OWNER_PHONE,
        name: env.OWNER_NAME || 'Owner',
        role: 'owner',
        isActive: true,
        password: env.OWNER_PASSWORD,
        permissions: {
          billing: true,
          discounts: true,
          purchases: true,
          expiryReturn: true,
          inventoryAdjust: true,
          reports: true,
          staffSettings: true,
        },
      }),
    );
  });
}
export async function editStaff(
  db: Db,
  { password, ...member }: ReturnType<typeof s.staff.parse>,
  id?: string,
) {
  if (id) {
    const old = await one(db, 'staff', id);
    check(
      old.role !== 'owner' || (member.isActive && member.role === 'owner'),
      'Cannot remove or deactivate owner',
    );
  } else check(password, 'New staff require a password');
  const user = await save(db, 'staff', { ...member, id: id ?? randomUUID() });
  if (password)
    await db.query(
      'INSERT INTO credentials VALUES ($1,$2) ON CONFLICT(id) DO UPDATE SET password_hash=excluded.password_hash',
      [user.id, await hash(password)],
    );
  await db.query('DELETE FROM sessions WHERE staff_id=$1', [user.id]);
  return user;
}
export async function signIn(pool: pg.Pool, body: unknown) {
  const credentials = s.login.parse(body);
  const {
    rows: [row],
  } = await pool.query(
    "SELECT password_hash FROM credentials c JOIN staff s ON c.id=s.id WHERE s.data->>'phone'=$1",
    [credentials.phone],
  );
  const candidate = await hash(credentials.password, row?.password_hash.split(':')[0]);
  check(
    row && timingSafeEqual(Buffer.from(row.password_hash), Buffer.from(candidate)),
    'Invalid login',
    401,
  );
  return transaction(pool, true, async (db) => {
    const {
      rows: [user],
    } = await db.query(
      "SELECT s.data FROM staff s JOIN credentials c USING(id) WHERE data->>'phone'=$1 AND password_hash=$2 FOR UPDATE",
      [credentials.phone, candidate],
    );
    check(user?.data.isActive, 'Invalid login', 401);
    const token = randomBytes(32).toString('hex');
    await db.query('DELETE FROM sessions WHERE expires_at<now()');
    const {
      rows: [session],
    } = await db.query(
      "INSERT INTO sessions VALUES ($1,$2,now()+interval '12 hours') RETURNING expires_at",
      [digest(token), user.data.id],
    );
    return { token, expiresAt: session.expires_at, staff: user.data };
  });
}
export function sessionKey(header?: string) {
  check(header?.startsWith('Bearer '), 'Login required', 401);
  return digest(header!.slice(7));
}
export async function actor(db: Db, header?: string) {
  const [user] = await list(
    db,
    'staff',
    'JOIN sessions ON staff.id=sessions.staff_id WHERE digest=$1 AND expires_at>now()',
    [sessionKey(header)],
  );
  check(user?.isActive, 'Session expired', 401);
  return user;
}
