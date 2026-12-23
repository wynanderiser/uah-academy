// Where students' pictures are kept.
//
// In production this is a Cloudflare R2 bucket, spoken to through R2's S3-compatible API.
// Requests are signed here with AWS Signature Version 4 using Node's own crypto, so no
// extra library is needed. The bucket stays private: pictures only ever reach a browser
// through the server, which checks who is asking first.
//
// Settings (Render → Environment):
//   R2_ENDPOINT           https://<account id>.r2.cloudflarestorage.com
//   R2_ACCESS_KEY_ID      from the R2 API token
//   R2_SECRET_ACCESS_KEY  from the R2 API token
//   R2_BUCKET             the bucket's name (default: uah-academy-work)
//
// For local testing only, STORAGE_DRIVER=local keeps files in a folder on disk instead.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const sha256Hex = (data) => crypto.createHash('sha256').update(data).digest('hex');
const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();

// Each path segment of an object key is encoded as S3 expects (RFC 3986, "/" kept).
function encodeKey(key) {
  return key.split('/').map(part => encodeURIComponent(part).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase())).join('/');
}

// Builds the Authorization header for one request. Exported so it can be checked against
// AWS's published example signatures.
function signRequest({ method, host, path: reqPath, query = '', headers, payloadHash, accessKeyId, secretAccessKey, region, service = 's3', amzDate }) {
  const dateStamp = amzDate.slice(0, 8);
  const all = Object.assign({}, headers, { host, 'x-amz-content-sha256': payloadHash, 'x-amz-date': amzDate });
  const names = Object.keys(all).map(n => n.toLowerCase()).sort();
  const lower = {};
  Object.keys(all).forEach(n => { lower[n.toLowerCase()] = String(all[n]).trim().replace(/\s+/g, ' '); });
  const canonicalHeaders = names.map(n => `${n}:${lower[n]}\n`).join('');
  const signedHeaders = names.join(';');
  const canonicalRequest = [method, reqPath, query, canonicalHeaders, signedHeaders, payloadHash].join('\n');
  const scope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(canonicalRequest)].join('\n');
  const kDate = hmac('AWS4' + secretAccessKey, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, service);
  const kSigning = hmac(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');
  return {
    authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    headers: all
  };
}

function r2Storage({ endpoint, accessKeyId, secretAccessKey, bucket }) {
  const url = new URL(endpoint);
  const host = url.host;

  // A time-limited link that lets a browser PUT or GET one object directly, without the file passing
  // through the server (used for large print files). Only the host header is signed.
  function presign(method, key, expiresSeconds) {
    const reqPath = `/${encodeURIComponent(bucket)}/${encodeKey(key)}`;
    const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '');
    const dateStamp = amzDate.slice(0, 8), scope = `${dateStamp}/auto/s3/aws4_request`;
    const q = { 'X-Amz-Algorithm': 'AWS4-HMAC-SHA256', 'X-Amz-Credential': `${accessKeyId}/${scope}`, 'X-Amz-Date': amzDate,
      'X-Amz-Expires': String(expiresSeconds), 'X-Amz-SignedHeaders': 'host' };
    const enc = (v) => encodeURIComponent(v).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
    const query = Object.keys(q).sort().map(k => `${enc(k)}=${enc(q[k])}`).join('&');
    const canonical = [method, reqPath, query, `host:${host}\n`, 'host', 'UNSIGNED-PAYLOAD'].join('\n');
    const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(canonical)].join('\n');
    let k = hmac('AWS4' + secretAccessKey, dateStamp); k = hmac(k, 'auto'); k = hmac(k, 's3'); k = hmac(k, 'aws4_request');
    const sig = crypto.createHmac('sha256', k).update(stringToSign).digest('hex');
    return `${url.protocol}//${host}${reqPath}?${query}&X-Amz-Signature=${sig}`;
  }

  async function send(method, key, body, contentType, range) {
    const reqPath = `/${encodeURIComponent(bucket)}/${encodeKey(key)}`;
    const payload = body || Buffer.alloc(0);
    const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '');
    const extra = contentType ? { 'content-type': contentType } : {};
    if (range) extra.range = range;
    const signed = signRequest({
      method, host, path: reqPath, headers: extra, payloadHash: sha256Hex(payload),
      accessKeyId, secretAccessKey, region: 'auto', amzDate
    });
    const headers = Object.assign({}, signed.headers, { authorization: signed.authorization });
    delete headers.host; // fetch sets this itself
    const res = await fetch(`${url.protocol}//${host}${reqPath}`, { method, headers, body: method === 'PUT' ? payload : undefined });
    return res;
  }

  return {
    name: 'r2',
    async put(key, buffer, contentType) {
      const res = await send('PUT', key, buffer, contentType);
      if (!res.ok) throw new Error(`Image storage refused the upload (${res.status}): ${(await res.text()).slice(0, 300)}`);
    },
    async get(key) {
      const res = await send('GET', key);
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`Image storage read failed (${res.status})`);
      return { buffer: Buffer.from(await res.arrayBuffer()), contentType: res.headers.get('content-type') || 'application/octet-stream' };
    },
    async remove(key) {
      const res = await send('DELETE', key);
      if (!res.ok && res.status !== 404) throw new Error(`Image storage delete failed (${res.status})`);
    },
    // Part of an object (for reading a file's header without downloading all of it).
    async getRange(key, start, end) {
      const res = await send('GET', key, null, null, `bytes=${start}-${end}`);
      if (res.status === 404) return null;
      if (!res.ok && res.status !== 206) throw new Error(`Image storage read failed (${res.status})`);
      return Buffer.from(await res.arrayBuffer());
    },
    async size(key) {
      const res = await send('HEAD', key);
      if (res.status === 404) return null;
      return Number(res.headers.get('content-length')) || 0;
    },
    presignPut: (key, secs) => presign('PUT', key, secs),
    presignGet: (key, secs) => presign('GET', key, secs)
  };
}

function localStorage(dir) {
  const full = (key) => {
    const p = path.resolve(dir, key);
    if (!p.startsWith(path.resolve(dir) + path.sep)) throw new Error('Bad storage key');
    return p;
  };
  return {
    name: 'local',
    async put(key, buffer, contentType) {
      fs.mkdirSync(path.dirname(full(key)), { recursive: true });
      fs.writeFileSync(full(key), buffer);
      fs.writeFileSync(full(key) + '.type', contentType || 'application/octet-stream');
    },
    async get(key) {
      if (!fs.existsSync(full(key))) return null;
      const typeFile = full(key) + '.type';
      return { buffer: fs.readFileSync(full(key)), contentType: fs.existsSync(typeFile) ? fs.readFileSync(typeFile, 'utf8') : 'application/octet-stream' };
    },
    async remove(key) {
      [full(key), full(key) + '.type'].forEach(p => { if (fs.existsSync(p)) fs.unlinkSync(p); });
    },
    async getRange(key, start, end) {
      if (!fs.existsSync(full(key))) return null;
      const fd = fs.openSync(full(key), 'r'), len = Math.max(0, end - start + 1), buf = Buffer.alloc(len);
      const n = fs.readSync(fd, buf, 0, len, start); fs.closeSync(fd); return buf.subarray(0, n);
    },
    async size(key) { return fs.existsSync(full(key)) ? fs.statSync(full(key)).size : null; },
    // Local testing only: uploads and downloads go through the app itself (see lib/printfiles.js).
    presignPut: null, presignGet: null, localPath: full
  };
}

function createStorage(env = process.env) {
  if (env.STORAGE_DRIVER === 'local') return localStorage(env.LOCAL_STORAGE_DIR || path.join(__dirname, '..', '.local-storage'));
  if (env.R2_ENDPOINT && env.R2_ACCESS_KEY_ID && env.R2_SECRET_ACCESS_KEY) {
    return r2Storage({
      endpoint: env.R2_ENDPOINT,
      accessKeyId: env.R2_ACCESS_KEY_ID,
      secretAccessKey: env.R2_SECRET_ACCESS_KEY,
      bucket: env.R2_BUCKET || 'uah-academy-work'
    });
  }
  return null; // not set up yet: portfolio routes say so plainly
}

module.exports = { createStorage, signRequest, encodeKey };
