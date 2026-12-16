// Web version of "node:sqlite": the same SQLite database engine compiled for
// the browser (sql.js). The database file is kept in the web file store.
const fs = require("./fs");

let SQL = null;
function setEngine(s) {
  SQL = s;
}

class StatementSync {
  constructor(owner, sql) {
    this.owner = owner;
    this.sql = sql;
  }
  _bind(params) {
    return params.map((v) => (v === undefined ? null : typeof v === "boolean" ? (v ? 1 : 0) : typeof v === "bigint" ? Number(v) : v));
  }
  get(...params) {
    const st = this.owner.db.prepare(this.sql);
    try {
      st.bind(this._bind(params));
      return st.step() ? st.getAsObject() : undefined;
    } finally {
      st.free();
    }
  }
  all(...params) {
    const st = this.owner.db.prepare(this.sql);
    const rows = [];
    try {
      st.bind(this._bind(params));
      while (st.step()) rows.push(st.getAsObject());
    } finally {
      st.free();
    }
    return rows;
  }
  iterate(...params) {
    return this.all(...params)[Symbol.iterator]();
  }
  run(...params) {
    const st = this.owner.db.prepare(this.sql);
    try {
      st.bind(this._bind(params));
      while (st.step()) {
        /* run to completion */
      }
    } finally {
      st.free();
    }
    const changes = this.owner.db.getRowsModified();
    const r = this.owner.db.exec("SELECT last_insert_rowid()");
    const lastInsertRowid = r.length ? r[0].values[0][0] : 0;
    this.owner._changed();
    return { changes, lastInsertRowid };
  }
  setReadBigInts() {}
}

class DatabaseSync {
  constructor(path) {
    if (!SQL) throw new Error("The database engine is not loaded yet.");
    this.path = path;
    let bytes = null;
    try {
      if (fs.existsSync(path)) bytes = fs.readFileSync(path);
    } catch (e) {
      bytes = null;
    }
    this.db = bytes && bytes.length ? new SQL.Database(new Uint8Array(bytes)) : new SQL.Database();
    this.pragmas = [];
    this.inTx = false;
    this.timer = null;
    DatabaseSync.open.add(this);
  }
  exec(sql) {
    if (/^\s*PRAGMA\s+journal_mode/i.test(sql)) return; // not needed in the browser
    const into = /^\s*VACUUM\s+INTO\s+'((?:[^']|'')+)'\s*;?\s*$/i.exec(sql);
    if (into) {
      // A copy of the database into the web file store (backups).
      const data = this.db.export();
      for (const p of this.pragmas) this.db.exec(p);
      fs.writeFileSync(into[1].replace(/''/g, "'"), data);
      return;
    }
    if (/^\s*PRAGMA\s+foreign_keys/i.test(sql)) this.pragmas.push(sql);
    this.db.exec(sql);
    if (/^\s*BEGIN/i.test(sql)) this.inTx = true;
    else if (/^\s*(COMMIT|END|ROLLBACK)\s*;?\s*$/i.test(sql)) this.inTx = false;
    if (!/^\s*(BEGIN|SELECT|PRAGMA)/i.test(sql)) this._changed();
  }
  prepare(sql) {
    return new StatementSync(this, sql);
  }
  _changed() {
    if (this.inTx) return; // saved after COMMIT
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.save(), 700);
  }
  save() {
    clearTimeout(this.timer);
    this.timer = null;
    if (!this.db) return;
    if (this.inTx) return this._changed();
    let data;
    try {
      data = this.db.export(); // export reopens the database: restore the pragmas
    } catch (e) {
      this.timer = setTimeout(() => this.save(), 700);
      return;
    }
    for (const p of this.pragmas) this.db.exec(p);
    fs.writeFileSync(this.path, data);
  }
  close() {
    if (this.timer) this.save();
    DatabaseSync.open.delete(this);
    try {
      this.db.close();
    } catch (e) {
      /* ignore */
    }
    this.db = null;
  }
}
DatabaseSync.open = new Set();
DatabaseSync.flushAll = () => {
  for (const d of DatabaseSync.open) if (d.timer) d.save();
};

module.exports = { DatabaseSync, StatementSync, setEngine };
