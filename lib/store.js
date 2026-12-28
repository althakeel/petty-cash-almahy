import fs from 'node:fs/promises';
import path from 'node:path';
import { MongoClient } from 'mongodb';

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

export async function getStore() {
  if (process.env.MONGODB_URI) return mongoStore(await mongoDb());
  return fileStore();
}
