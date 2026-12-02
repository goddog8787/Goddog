// Workers connect to the same named database as the Node deployment through Firestore v1.
import { createSign } from 'node:crypto';
import { env } from 'cloudflare:workers';

const project = workerPublicConfig.projectId;
const database = workerPublicConfig.firestoreDatabaseId;
const root = `projects/${project}/databases/${database}/documents`;
const emulator = process.env.FIRESTORE_EMULATOR_HOST;
const origin = emulator ? `http://${emulator}` : 'https://firestore.googleapis.com';
let cachedToken;

function readinessError(reason) {
  return Object.assign(new Error('Firestore connection failed'), { readinessReason: reason });
}

function readServiceAccount(secret) {
  if (!secret) throw readinessError('credential_missing');
  let account = secret;
  for (let level = 0; typeof account === 'string' && level < 2; level++) {
    const text = account.trim();
    try {
      account = JSON.parse(text);
    } catch {
      // Some text views render the PEM's escaped newlines as actual line breaks.
      // Only normalize formatting; the key bytes must remain exactly as supplied.
      const normalized = text
        .replace(/[“”]/g, '"')
        .replace(/([{,]\s*)([a-z][a-z_0-9]*)(\s*:)/g, '$1"$2"$3')
        .replace(/-----BEGIN PRIVATE KEY-----[\s\S]*?-----END PRIVATE KEY-----[\r\n]*/g,
          pem => pem.replace(/\r\n|[\r\n]/g, '\\n'));
      try {
        account = JSON.parse(normalized);
      } catch {
        if (text.includes('-----BEGIN PRIVATE KEY-----') && !text.includes('-----END PRIVATE KEY-----')) {
          throw readinessError('credential_private_key_incomplete');
        }
        if (text.startsWith('{') && !text.endsWith('}')) throw readinessError('credential_document_incomplete');
        if (!text.includes('private_key') || !text.includes('client_email')) {
          throw readinessError('credential_document_unrecognized');
        }
        throw readinessError('credential_invalid_json');
      }
    }
  }
  if (account?.type !== 'service_account' || typeof account.client_email !== 'string' ||
      !account.client_email || typeof account.private_key !== 'string' || !account.private_key) {
    throw readinessError('credential_missing_fields');
  }
  return account;
}

async function accessToken() {
  if (emulator) return 'owner';
  if (cachedToken && cachedToken.expires > Date.now() + 60000) return cachedToken.value;
  const account = readServiceAccount(env.FIREBASE_SERVICE_ACCOUNT_JSON);
  const endpoint = 'https://oauth2.googleapis.com/token';
  const now = Math.floor(Date.now() / 1000);
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const claims = { iss: account.client_email, scope: 'https://www.googleapis.com/auth/datastore', aud: endpoint, iat: now, exp: now + 3600 };
  const unsigned = encode({ alg: 'RS256', typ: 'JWT' }) + '.' + encode(claims);
  let signature;
  try {
    const pem = account.private_key.replaceAll('\\n', '\n');
    signature = createSign('RSA-SHA256').update(unsigned).sign(pem, 'base64url');
  } catch {
    throw readinessError('credential_unreadable_private_key');
  }
  const res = await fetch(endpoint, { method: 'POST', body: new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: unsigned + '.' + signature,
  }) });
  if (!res.ok) {
    const error = await res.json().catch(() => ({}));
    throw readinessError(error.error === 'invalid_grant' ? 'google_rejected_signature_or_account' : 'google_token_exchange_failed');
  }
  const token = await res.json();
  cachedToken = { value: token.access_token, expires: Date.now() + token.expires_in * 1000 };
  return cachedToken.value;
}

export const tokenVerifier = {
  async verifyIdToken(token) {
    const res = await fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + encodeURIComponent(workerPublicConfig.apiKey), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken: token }),
    });
    if (!res.ok) throw new Error('Invalid Firebase token');
    const { users } = await res.json();
    const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
    if (!users?.[0]?.localId || users[0].disabled || users[0].localId !== claims.sub ||
        claims.aud !== project || claims.iss !== 'https://securetoken.google.com/' + project ||
        !(claims.exp > Date.now() / 1000)) throw new Error('Invalid Firebase identity');
    return { ...claims, uid: claims.sub };
  },
};

async function call(method, body) {
  const res = await fetch(origin + '/v1/' + root + ':' + method, {
    method: 'POST', headers: { Authorization: 'Bearer ' + await accessToken(), 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) {
    const code = data?.error?.status;
    const reasons = {
      PERMISSION_DENIED: 'firestore_permission_denied', NOT_FOUND: 'firestore_database_not_found',
      FAILED_PRECONDITION: 'firestore_precondition', INVALID_ARGUMENT: 'firestore_invalid_request',
      UNAUTHENTICATED: 'firestore_unauthenticated', RESOURCE_EXHAUSTED: 'firestore_quota',
    };
    const disabled = data?.error?.details?.some(detail => detail.reason === 'SERVICE_DISABLED');
    const reason = disabled ? 'firestore_api_disabled' : reasons[code] || 'firestore_request_failed';
    throw Object.assign(readinessError(reason), { code });
  }
  return data;
}

function fields(object) {
  return Object.fromEntries(Object.entries(object).map(([key, value]) => [key, encode(value)]));
}
function encode(value) {
  if (value === null) return { nullValue: null };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (typeof value === 'string') return { stringValue: value };
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Number.isSafeInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
  }
  if (Array.isArray(value)) return { arrayValue: { values: value.map(encode) } };
  if (value && Object.getPrototypeOf(value) === Object.prototype) return { mapValue: { fields: fields(value) } };
  throw new Error('Unsupported Firestore field');
}
function decode(value) {
  if ('nullValue' in value) return null;
  if ('mapValue' in value) return readFields(value.mapValue.fields);
  if ('arrayValue' in value) return (value.arrayValue.values || []).map(decode);
  if ('integerValue' in value) return Number(value.integerValue);
  return Object.values(value)[0];
}
function readFields(object = {}) {
  return Object.fromEntries(Object.entries(object).map(([key, value]) => [key, decode(value)]));
}
function snapshot(ref, doc) {
  return { ref, id: ref.id, exists: Boolean(doc), data: () => doc ? readFields(doc.fields) : undefined };
}
async function getMany(refs, transaction) {
  if (!refs.length) return [];
  const result = await call('batchGet', { documents: refs.map(ref => ref.name), transaction });
  const docs = new Map(result.map(row => [row.found?.name || row.missing, row.found]));
  return refs.map(ref => {
    if (!docs.has(ref.name)) throw new Error('Incomplete Firestore response');
    return snapshot(ref, docs.get(ref.name));
  });
}

class WriteBatch {
  writes = [];
  constructor(transaction) { this.transaction = transaction; }
  async get(ref) { return (await this.getAll(ref))[0]; }
  getAll(...refs) { return getMany(refs, this.transaction); }
  set(ref, data) { this.writes.push({ update: { name: ref.name, fields: fields(data) } }); }
  create(ref, data) { this.set(ref, data); this.writes.at(-1).currentDocument = { exists: false }; }
  update(ref, data) {
    this.set(ref, data);
    Object.assign(this.writes.at(-1), { currentDocument: { exists: true }, updateMask: { fieldPaths: Object.keys(data) } });
  }
  delete(ref) { this.writes.push({ delete: ref.name }); }
  commit() { return call('commit', { writes: this.writes, transaction: this.transaction }); }
}

class Collection {
  constructor(id, query = {}) { this.id = id; this.query = query; }
  doc(id) {
    if (typeof id !== 'string' || !id || id.includes('/')) throw new Error('Invalid document ID');
    const ref = { id, name: root + '/' + this.id + '/' + id, async get() { return (await getMany([ref]))[0]; } };
    for (const method of ['set', 'create', 'update']) {
      ref[method] = data => { const batch = new WriteBatch(); batch[method](ref, data); return batch.commit(); };
    }
    return ref;
  }
  where(fieldPath, op, value) {
    if (op !== '==') throw new Error('Unsupported Firestore filter');
    return new Collection(this.id, { ...this.query, where: { fieldFilter: { field: { fieldPath }, op: 'EQUAL', value: encode(value) } } });
  }
  orderBy(fieldPath, direction) {
    return new Collection(this.id, { ...this.query, orderBy: [{ field: { fieldPath }, direction: direction === 'desc' ? 'DESCENDING' : 'ASCENDING' }] });
  }
  limit(limit) { return new Collection(this.id, { ...this.query, limit }); }
  async get() {
    const rows = await call('runQuery', { structuredQuery: { from: [{ collectionId: this.id }], ...this.query } });
    return { docs: rows.filter(row => row.document).map(({ document }) => snapshot(this.doc(document.name.split('/').pop()), document)) };
  }
}

export const inventoryDatabase = {
  collection(id) { return new Collection(id); },
  async runTransaction(fn) {
    for (let attempt = 0; ; attempt++) {
      const { transaction } = await call('beginTransaction', {});
      try {
        const batch = new WriteBatch(transaction);
        const result = await fn(batch);
        await batch.commit();
        return result;
      } catch (error) {
        await call('rollback', { transaction }).catch(() => {});
        if (error.code !== 'ABORTED' || attempt >= 4) throw error;
        await new Promise(resolve => setTimeout(resolve, 30 * 2 ** attempt + Math.random() * 40));
      }
    }
  },
};
