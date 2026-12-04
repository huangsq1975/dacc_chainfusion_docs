// Helpers for the full-flow e2e. Run by run.sh with Node 16; modules come from digiquick-api.
const path = require('path');
const fs = require('fs');
const API_DIR = process.env.DQ_API_DIR;
if (!API_DIR) throw new Error('DQ_API_DIR is not set; start the test with run.sh');
const R = (m) => require(path.join(API_DIR, 'node_modules', m));
const axios = R('axios');
const FormData = R('form-data');
const argon2 = R('argon2');
const { Client } = R('pg');

/** state.json, logs/ (mail.jsonl) */
const S = process.env.E2E_WORK_DIR;
const API = `http://localhost:${process.env.MAIN_PORT}`;
const MOCK = `http://127.0.0.1:${process.env.MOCK_PORT}`;
const STATE = path.join(S, 'state.json');

const state = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, 'utf8')) : {};
const save = () => fs.writeFileSync(STATE, JSON.stringify(state, null, 2));

let db;
const sql = async (text, params) => {
  if (!db) {
    db = new Client({
      host: process.env.DATABASE_HOST, port: Number(process.env.DATABASE_PORT),
      user: process.env.DATABASE_USER, password: process.env.DATABASE_PASSWORD,
      database: process.env.DATABASE_NAME,
    });
    await db.connect();
  }
  return (await db.query(text, params)).rows;
};

/** GraphQL as a session: a cookie jar per name, merged by cookie name like a browser */
const jars = {};
const cookieHeader = (who) =>
  Object.entries(jars[who] ?? {}).map(([k, v]) => `${k}=${v}`).join('; ');
const keepCookies = (who, res) => {
  const jar = (jars[who] = jars[who] ?? {});
  for (const c of res.headers['set-cookie'] ?? []) {
    const [pair, ...attrs] = c.split(';');
    const eq = pair.indexOf('=');
    const name = pair.slice(0, eq).trim();
    const value = pair.slice(eq + 1).trim();
    // an expired or emptied cookie is removed
    const expired = attrs.some((a) => /^\s*max-age\s*=\s*(0|-)/i.test(a) || (/^\s*expires\s*=/i.test(a) && Date.parse(a.split('=').slice(1).join('=')) < Date.now()));
    if (expired || value === '') delete jar[name];
    else jar[name] = value;
  }
};
const gql = async (who, query, variables) => {
  const res = await axios.post(`${API}/graphql`, { query, variables }, {
    headers: { cookie: cookieHeader(who) },
    validateStatus: () => true,
  });
  keepCookies(who, res);
  if (res.data.errors) {
    const e = new Error(`[${who}] ${res.data.errors.map((x) => x.message).join('; ')}`);
    e.errors = res.data.errors;
    throw e;
  }
  return res.data.data;
};

const upload = async (who, name, buffer) => {
  const form = new FormData();
  form.append('file', buffer, { filename: name, contentType: 'application/pdf' });
  const res = await axios.post(`${API}/disk/upload`, form, {
    headers: { ...form.getHeaders(), cookie: cookieHeader(who) },
    validateStatus: () => true,
  });
  keepCookies(who, res);
  if (res.status >= 300) throw new Error(`upload ${res.status} ${JSON.stringify(res.data)}`);
  return res.data.id;
};

const setPassword = async (email, password) => {
  const hash = await argon2.hash(password, { type: argon2.argon2id });
  await sql(`UPDATE "Accounts" SET "password"=$1 WHERE "email"=$2`, [hash, email]);
};

const mails = () =>
  fs.existsSync(path.join(S, 'logs/mail.jsonl'))
    ? fs.readFileSync(path.join(S, 'logs/mail.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    : [];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (label, check, ms = 120_000) => {
  const start = Date.now();
  let last;
  while (Date.now() - start < ms) {
    last = await check();
    if (last) return last;
    await sleep(1000);
  }
  throw new Error(`timed out: ${label}`);
};

const results = [];
const step = async (label, fn) => {
  const t = Date.now();
  try {
    const out = await fn();
    results.push({ label, ok: true });
    console.log(`PASS ${label} (${((Date.now() - t) / 1000).toFixed(1)}s)${out ? ' — ' + out : ''}`);
  } catch (e) {
    results.push({ label, ok: false });
    console.log(`FAIL ${label}: ${e.message}`);
    if (e && typeof e === 'object') e.stepFailure = true;
    throw e;
  }
};

const mockState = async () => (await axios.get(`${MOCK}/mock/state`)).data.data;

module.exports = { axios, sql, gql, upload, setPassword, mails, until, sleep, step, state, save, mockState, results, API, MOCK, closeDb: () => db?.end() };
