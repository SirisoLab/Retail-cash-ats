// Klien Accurate Online API (API Token "aat." + Signature Secret)
import crypto from 'node:crypto';

const ACCOUNT_HOST = 'https://account.accurate.id';

function pad(n) {
  return String(n).padStart(2, '0');
}

// Format timestamp Accurate: dd/MM/yyyy HH:mm:ss (waktu lokal WIB)
function timestamp() {
  const d = new Date(Date.now() + 7 * 3600 * 1000); // UTC+7
  return `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}

export class AccurateClient {
  constructor({ token, secret, dbId }) {
    this.token = token;
    this.secret = secret;
    this.dbId = dbId;
    this.host = null;
    this.session = null;
  }

  headers(extra = {}) {
    const ts = timestamp();
    const sig = crypto.createHmac('sha256', this.secret).update(ts).digest('base64');
    return {
      Authorization: `Bearer ${this.token}`,
      'X-Api-Timestamp': ts,
      'X-Api-Signature': sig,
      ...(this.session ? { 'X-Session-ID': this.session } : {}),
      ...extra,
    };
  }

  async raw(url, params) {
    const u = new URL(url);
    for (const [k, v] of Object.entries(params || {})) {
      if (v !== undefined && v !== null && v !== '') u.searchParams.set(k, v);
    }
    const res = await fetch(u, { headers: this.headers() });
    const text = await res.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      throw new Error(`Accurate ${res.status}: ${text.slice(0, 300)}`);
    }
    return { status: res.status, json };
  }

  // API Token "aat." sudah termasuk sesi database, jadi cukup cari host dari db-list
  async open() {
    const { json } = await this.raw(`${ACCOUNT_HOST}/api/api-token.do`);
    const db = json?.d?.database;
    if (!json.s || !db?.host) {
      throw new Error(`api-token.do gagal: ${JSON.stringify(json).slice(0, 300)}`);
    }
    this.host = db.host;
    this.dbName = db.alias || db.name;
    return db;
  }

  async call(path, params, retry = true) {
    if (!this.host) await this.open();
    const { json } = await this.raw(`${this.host}/accurate/api/${path}`, params);
    if (json.s === false && retry && /session|expired|invalid/i.test(JSON.stringify(json.d || ''))) {
      this.host = null;
      this.session = null;
      return this.call(path, params, false);
    }
    return json;
  }
}
