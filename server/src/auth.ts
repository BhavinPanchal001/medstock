import { createHash, scrypt, randomBytes, timingSafeEqual, randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import {
  check,
  list,
  one,
  save,
  store,
  transaction,
  tenantTransaction,
  primaryStore,
  type Db,
  type Tables,
} from './db.ts';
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
export async function hash(secret: string, salt = randomBytes(16).toString('hex')) {
  return salt + ':' + ((await derive(secret, salt, 64)) as Buffer).toString('hex');
}
export async function createOwner(db: Db, env: NodeJS.ProcessEnv = process.env) {
  check(
    s.phone.safeParse(env.OWNER_PHONE).success && s.password.safeParse(env.OWNER_PASSWORD).success,
    'Set OWNER_PHONE (digits) and OWNER_PASSWORD (12–128 characters) before first start',
  );
  return editStaff(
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
}
export async function setup(pool: pg.Pool, env: NodeJS.ProcessEnv = process.env) {
  await transaction(pool, true, async (db) => {
    await store(db, true);
    if ((await db.query('SELECT 1 FROM staff LIMIT 1')).rowCount) return;
    await createOwner(db, env);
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
  return tenantTransaction(pool, true, credentials.storeCode, async (db) => {
    // Lock the staff row against password and active-status changes while issuing
    // a session. Password hashing remains inside this store's transaction.
    const {
      rows: [row],
    } = await db.query(
      "SELECT s.data, c.password_hash FROM staff s JOIN credentials c USING(id) WHERE s.data->>'phone'=$1 FOR UPDATE OF s,c",
      [credentials.phone],
    );
    const candidate = await hash(credentials.password, row?.password_hash.split(':')[0]);
    check(
      row?.data.isActive && timingSafeEqual(Buffer.from(row.password_hash), Buffer.from(candidate)),
      'Invalid login',
      401,
    );
    const random = randomBytes(32).toString('hex');
    const token = credentials.storeCode === primaryStore ? random : credentials.storeCode + '.' + random;
    await db.query('DELETE FROM sessions WHERE expires_at<now()');
    const {
      rows: [session],
    } = await db.query(
      "INSERT INTO sessions VALUES ($1,$2,now()+interval '12 hours') RETURNING expires_at",
      [digest(token), row.data.id],
    );
    return { token, expiresAt: session.expires_at, staff: row.data, storeCode: credentials.storeCode };
  });
}
function parseSession(header?: string) {
  const match = /^Bearer (?:(?<code>[a-z0-9][a-z0-9-]{2,31})\.)?(?<secret>[a-f0-9]{64})$/.exec(
    header || '',
  );
  check(match, 'Login required', 401);
  return { code: match.groups!.code || primaryStore, token: header!.slice(7) };
}
export const sessionStore = (header?: string) => parseSession(header).code;
export const sessionKey = (header?: string) => digest(parseSession(header).token);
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
