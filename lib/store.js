import fs from 'node:fs/promises';
import path from 'node:path';
import { MongoClient } from 'mongodb';
import { createClient } from '@supabase/supabase-js';

const EVENT_LIMIT = 200;
const cache = globalThis.__pettyCashStore ?? (globalThis.__pettyCashStore = {});

const strip = ({ _id, ...doc }) => ({ id: _id, ...doc });

async function mongoDb() {
  if (!cache.mongo) {
    const client = new MongoClient(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 8000 });
    cache.mongo = client.connect().then(async (c) => {
      const db = c.db(process.env.MONGODB_DB || 'petty_cash');
      await db.collection('events').createIndex({ at: -1 });
      await db.collection('entries').createIndex({ date: 1 });
      return db;
    }).catch((err) => {
      cache.mongo = null;
      client.close().catch(() => {});
      throw err;
    });
  }
  return cache.mongo;
}

function mongoStore(db) {
  const settings = db.collection('settings');
  const entries = db.collection('entries');
  const events = db.collection('events');

  return {
    kind: 'mongodb',
    async read() {
      const [main, entryDocs, eventDocs] = await Promise.all([
        settings.findOne({ _id: 'main' }),
        entries.find().toArray(),
        events.find().sort({ at: -1 }).limit(EVENT_LIMIT).toArray(),
      ]);
      return {
        opening: main?.opening ?? 0,
        startDate: main?.startDate ?? '',
        sheet: main?.sheet ?? null,
        entries: entryDocs.map(strip),
        events: eventDocs.map(strip),
      };
    },
    async insertEntry({ id, ...doc }) {
      try {
        await entries.insertOne({ _id: id, ...doc });
        return true;
      } catch (err) {
        if (err.code === 11000) return false;
        throw err;
      }
    },
    async updateEntry(id, value) {
      const before = await entries.findOneAndUpdate({ _id: id }, { $set: value }, { returnDocument: 'before' });
      return before ? strip(before) : null;
    },
    async deleteEntry(id) {
      const doc = await entries.findOneAndDelete({ _id: id });
      return doc ? strip(doc) : null;
    },
    async setSettings(value) {
      const before = await settings.findOneAndUpdate(
        { _id: 'main' }, { $set: value }, { upsert: true, returnDocument: 'before' });
      return before?.opening ?? 0;
    },
    async addEvent({ id, ...doc }) {
      await events.insertOne({ _id: id, ...doc });
      const cutoff = await events.find({}, { projection: { at: 1 } }).sort({ at: -1 }).skip(EVENT_LIMIT).limit(1).next();
      if (cutoff) await events.deleteMany({ at: { $lte: cutoff.at } });
    },
    async syncSheet(sheetEntries, settingsUpdate) {
      const ids = sheetEntries.map((e) => e.id);
      if (sheetEntries.length) {
        await entries.bulkWrite(sheetEntries.map(({ id, ...d }) => ({
          replaceOne: { filter: { _id: id }, replacement: d, upsert: true },
        })));
      }
      await entries.deleteMany({ source: 'sheet', _id: { $nin: ids } });
      await settings.updateOne({ _id: 'main' }, { $set: settingsUpdate }, { upsert: true });
    },
    async replaceAll(data) {
      await Promise.all([entries.deleteMany({}), events.deleteMany({})]);
      if (data.entries.length) await entries.insertMany(data.entries.map(({ id, ...d }) => ({ _id: id, ...d })));
      if (data.events.length) await events.insertMany(data.events.map(({ id, ...d }) => ({ _id: id, ...d })));
      const update = { opening: data.opening, startDate: data.startDate };
      if (data.sheet !== undefined) update.sheet = data.sheet;
      await settings.updateOne({ _id: 'main' }, { $set: update }, { upsert: true });
    },
  };
}

function fileStore() {
  const file = process.env.LEDGER_FILE || path.join(process.cwd(), 'data', 'ledger.json');

  async function load() {
    try {
      return { opening: 0, startDate: '', entries: [], events: [], ...JSON.parse(await fs.readFile(/*turbopackIgnore: true*/ file, 'utf8')) };
    } catch (err) {
      if (err.code === 'ENOENT') return { opening: 0, startDate: '', entries: [], events: [] };
      throw err;
    }
  }

  function change(fn) {
    const run = (cache.queue ?? Promise.resolve()).then(async () => {
      const data = await load();
      const result = fn(data);
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file + '.tmp', JSON.stringify(data, null, 2));
      await fs.rename(file + '.tmp', file);
      return result;
    });
    cache.queue = run.catch(() => {});
    return run;
  }

  return {
    kind: 'local',
    read: async () => { await cache.queue; return load(); },
    insertEntry: (entry) => change((d) => {
      if (d.entries.some((e) => e.id === entry.id)) return false;
      d.entries.push(entry);
      return true;
    }),
    updateEntry: (id, value) => change((d) => {
      const i = d.entries.findIndex((e) => e.id === id);
      if (i < 0) return null;
      const before = d.entries[i];
      d.entries[i] = { ...before, ...value };
      return before;
    }),
    deleteEntry: (id) => change((d) => {
      const i = d.entries.findIndex((e) => e.id === id);
      return i < 0 ? null : d.entries.splice(i, 1)[0];
    }),
    setSettings: (value) => change((d) => {
      const before = d.opening;
      Object.assign(d, value);
      return before;
    }),
    addEvent: (event) => change((d) => { d.events = [event, ...d.events].slice(0, EVENT_LIMIT); }),
    syncSheet: (sheetEntries, settingsUpdate) => change((d) => {
      d.entries = [...d.entries.filter((e) => e.source !== 'sheet'), ...sheetEntries];
      Object.assign(d, settingsUpdate);
    }),
    replaceAll: (data) => change((d) => { Object.assign(d, data); }),
  };
}

function raiseSupabase(error) {
  if (!error) return;
  const err = new Error(error.message);
  err.name = 'SupabaseError';
  err.code = error.code;
  throw err;
}

function supabaseKey() {
  if (!process.env.SUPABASE_SECRET_KEY) throw new Error('Missing SUPABASE_SECRET_KEY');
  return process.env.SUPABASE_SECRET_KEY;
}

function supabaseClient() {
  if (!cache.supabase) {
    cache.supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, supabaseKey(), {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return cache.supabase;
}

const compact = (row) => Object.fromEntries(Object.entries(row).filter(([, value]) => value != null));

function fromEntry(row) {
  return compact({
    id: row.id,
    kind: row.kind,
    amount: Number(row.amount),
    description: row.description,
    date: row.date,
    createdAt: Number(row.created_at),
    source: row.source,
  });
}

function toEntry({ id, createdAt, source, ...doc }) {
  return compact({ id, ...doc, created_at: createdAt, source: source ?? null });
}

function fromEvent(row) {
  return compact({
    id: row.id,
    action: row.action,
    at: Number(row.at),
    amount: Number(row.amount),
    balance: Number(row.balance),
    kind: row.kind,
    description: row.description,
    date: row.date,
    entryId: row.entry_id,
    source: row.source,
    previous: row.previous == null ? null : Number(row.previous),
  });
}

function toEvent({ id, entryId, ...doc }) {
  return compact({ id, ...doc, entry_id: entryId ?? null });
}

function settingsPatch(value) {
  const patch = {};
  if (value.opening != null) patch.opening = value.opening;
  if (value.startDate != null) patch.start_date = value.startDate;
  if ('sheet' in value) patch.sheet = value.sheet;
  return patch;
}

async function fetchAll(db, table) {
  const pageSize = 1000;
  const rows = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await db.from(table).select('*').order('id').range(from, from + pageSize - 1);
    raiseSupabase(error);
    rows.push(...data);
    if (data.length < pageSize) return rows;
  }
}

function supabaseStore() {
  const db = supabaseClient();
  const settings = () => db.from('settings');
  const entries = () => db.from('entries');
  const events = () => db.from('events');

  return {
    kind: 'supabase',
    async saveExcelRows(url, rows) {
      const { error } = await settings().upsert({ id: 'xlsx:' + url, sheet: { rows } });
      raiseSupabase(error);
    },
    async excelRows(url) {
      const { data, error } = await settings().select('sheet').eq('id', 'xlsx:' + url).maybeSingle();
      raiseSupabase(error);
      return data?.sheet?.rows;
    },
    async notifySheetChange() {
      if (process.env.NEXT_PUBLIC_LEDGER_REALTIME !== 'true') return;
      try {
        const channel = db.channel('ledger-refresh');
        const result = await channel.httpSend('changed', {}, { timeout: 2500 });
        if (!result.success) console.warn('Realtime refresh unavailable', result.status);
      } catch {
        console.warn('Realtime refresh unavailable. Polling remains active.');
      }
    },
    async read() {
      const [main, entryDocs, eventDocs] = await Promise.all([
        settings().select('*').eq('id', 'main').maybeSingle(),
        fetchAll(db, 'entries'),
        events().select('*').order('at', { ascending: false }).limit(EVENT_LIMIT),
      ]);
      raiseSupabase(main.error);
      raiseSupabase(eventDocs.error);
      const row = main.data;
      return {
        opening: row ? Number(row.opening) : 0,
        startDate: row?.start_date ?? '',
        sheet: row?.sheet ?? null,
        entries: entryDocs.map(fromEntry),
        events: (eventDocs.data ?? []).map(fromEvent),
      };
    },
    async insertEntry(entry) {
      const { error } = await entries().insert(toEntry(entry));
      if (error?.code === '23505') return false;
      raiseSupabase(error);
      return true;
    },
    async updateEntry(id, value) {
      const before = await entries().select('*').eq('id', id).maybeSingle();
      raiseSupabase(before.error);
      if (!before.data) return null;
      const { error } = await entries().update(toEntry({ ...fromEntry(before.data), ...value })).eq('id', id);
      raiseSupabase(error);
      return fromEntry(before.data);
    },
    async deleteEntry(id) {
      const before = await entries().select('*').eq('id', id).maybeSingle();
      raiseSupabase(before.error);
      if (!before.data) return null;
      const { error } = await entries().delete().eq('id', id);
      raiseSupabase(error);
      return fromEntry(before.data);
    },
    async setSettings(value) {
      const before = await settings().select('opening').eq('id', 'main').maybeSingle();
      raiseSupabase(before.error);
      const { error } = await settings().upsert({ id: 'main', ...settingsPatch(value) });
      raiseSupabase(error);
      return before.data ? Number(before.data.opening) : 0;
    },
    async addEvent(event) {
      const { error } = await events().insert(toEvent(event));
      raiseSupabase(error);
      const cutoff = await events().select('at').order('at', { ascending: false }).range(EVENT_LIMIT, EVENT_LIMIT);
      raiseSupabase(cutoff.error);
      if (cutoff.data?.[0]) {
        const removed = await events().delete().lte('at', cutoff.data[0].at);
        raiseSupabase(removed.error);
      }
    },
    async syncSheet(sheetEntries, settingsUpdate, previous = []) {
      for (let i = 0; i < sheetEntries.length; i += 500) {
        const saved = await entries().upsert(sheetEntries.slice(i, i + 500).map(toEntry));
        raiseSupabase(saved.error);
      }
      const ids = new Set(sheetEntries.map(entry => entry.id));
      const stale = previous.map(entry => entry.id).filter(id => !ids.has(id));
      for (let i = 0; i < stale.length; i += 50) {
        const removed = await entries().delete().eq('source', 'sheet').in('id', stale.slice(i, i + 50));
        raiseSupabase(removed.error);
      }
      const { error } = await settings().upsert({ id: 'main', ...settingsPatch(settingsUpdate) });
      raiseSupabase(error);
    },
    async replaceAll(data) {
      const [clearedEntries, clearedEvents] = await Promise.all([
        entries().delete().neq('id', ''),
        events().delete().neq('id', ''),
      ]);
      raiseSupabase(clearedEntries.error);
      raiseSupabase(clearedEvents.error);
      if (data.entries.length) raiseSupabase((await entries().insert(data.entries.map(toEntry))).error);
      if (data.events.length) raiseSupabase((await events().insert(data.events.map(toEvent))).error);
      const update = { opening: data.opening, startDate: data.startDate };
      if (data.sheet !== undefined) update.sheet = data.sheet;
      const { error } = await settings().upsert({ id: 'main', ...settingsPatch(update) });
      raiseSupabase(error);
    },
  };
}

export async function getStore() {
  if (process.env.NEXT_PUBLIC_SUPABASE_URL && supabaseKey()) return supabaseStore();
  if (process.env.MONGODB_URI) return mongoStore(await mongoDb());
  return fileStore();
}
