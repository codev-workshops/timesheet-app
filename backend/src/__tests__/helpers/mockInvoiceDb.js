/**
 * SQL-aware in-memory mock database for invoice, client, work entry,
 * and user settings route tests.
 *
 * Supports parameterized queries, transactions (BEGIN/COMMIT/ROLLBACK),
 * UNIQUE(work_entry_id) enforcement on invoice_line_items, user_email
 * isolation, and common SQL patterns (JOIN, LEFT JOIN, NOT IN, NOT EXISTS,
 * BETWEEN, COUNT(*), INSERT OR IGNORE/REPLACE, UPDATE expressions).
 */

function resolveArgs(paramsOrCb, maybeCb) {
  if (typeof paramsOrCb === 'function') {
    return { params: [], cb: paramsOrCb };
  }
  return {
    params: Array.isArray(paramsOrCb) ? paramsOrCb : [],
    cb: typeof maybeCb === 'function' ? maybeCb : () => {}
  };
}

function normalizeSql(sql) {
  return String(sql).replace(/\s+/g, ' ').trim();
}

function splitTopLevel(str, delimiter = ',') {
  const parts = [];
  let current = '';
  let depth = 0;
  let inSingleQuote = false;

  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch === "'" && str[i - 1] !== '\\') {
      inSingleQuote = !inSingleQuote;
      current += ch;
    } else if (!inSingleQuote && ch === '(') {
      depth++;
      current += ch;
    } else if (!inSingleQuote && ch === ')') {
      depth--;
      current += ch;
    } else if (!inSingleQuote && depth === 0 && ch === delimiter) {
      parts.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim().length > 0) {
    parts.push(current.trim());
  }
  return parts;
}

function parseSqlToken(token, params, paramCursor) {
  const trimmed = token.trim();
  if (trimmed === '?') {
    return params[paramCursor.index++];
  }
  if (/^NULL$/i.test(trimmed)) {
    return null;
  }
  if (/^(CURRENT_TIMESTAMP|datetime\s*\(\s*'now'\s*\))$/i.test(trimmed)) {
    return new Date().toISOString();
  }
  if (/^date\s*\(\s*'now'\s*\)$/i.test(trimmed)) {
    return new Date().toISOString().slice(0, 10);
  }
  if (/^'.*'$/.test(trimmed)) {
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) {
    return Number(trimmed);
  }
  return trimmed;
}

function extractWhereClause(normalized) {
  // Find the outermost WHERE clause (not inside parentheses)
  let depth = 0;
  let inQuote = false;
  let whereStart = -1;

  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];
    if (ch === "'" && normalized[i - 1] !== '\\') {
      inQuote = !inQuote;
    } else if (!inQuote && ch === '(') {
      depth++;
    } else if (!inQuote && ch === ')') {
      depth--;
    } else if (!inQuote && depth === 0) {
      if (normalized.slice(i).match(/^WHERE\b/i)) {
        whereStart = i + 5;
        break;
      }
    }
  }

  if (whereStart === -1) return '';

  // Find end of WHERE clause (ORDER BY, GROUP BY, LIMIT at depth 0)
  let rest = normalized.slice(whereStart).trim();
  depth = 0;
  inQuote = false;
  for (let i = 0; i < rest.length; i++) {
    const ch = rest[i];
    if (ch === "'" && rest[i - 1] !== '\\') {
      inQuote = !inQuote;
    } else if (!inQuote && ch === '(') {
      depth++;
    } else if (!inQuote && ch === ')') {
      depth--;
    } else if (!inQuote && depth === 0) {
      if (rest.slice(i).match(/^(ORDER\s+BY|GROUP\s+BY|LIMIT)\b/i)) {
        return rest.slice(0, i).trim();
      }
    }
  }
  return rest;
}

function stripParenthesizedSubqueries(whereClause) {
  let result = '';
  let depth = 0;
  let inQuote = false;

  for (let i = 0; i < whereClause.length; i++) {
    const ch = whereClause[i];
    if (ch === "'" && whereClause[i - 1] !== '\\') {
      inQuote = !inQuote;
      if (depth === 0) result += ch;
    } else if (!inQuote && ch === '(') {
      depth++;
    } else if (!inQuote && ch === ')') {
      depth = Math.max(0, depth - 1);
    } else if (depth === 0) {
      result += ch;
    }
  }
  return result;
}

function parseWhereConditions(whereClause, params, startIndex = 0) {
  const conditions = [];
  if (!whereClause) return conditions;

  const normalizedWhere = whereClause.replace(
    /\(\s*CASE\b[^)]*(?:\([^)]*\)[^)]*)*\b(?:(\w+)\.)?date\b[^)]*(?:\([^)]*\)[^)]*)*END\s*\)/gi,
    (_, alias) => (alias ? `${alias}.date` : 'date')
  );
  const outerWhere = stripParenthesizedSubqueries(normalizedWhere);
  const paramCursor = { index: startIndex };

  // Match BETWEEN and comparison operators left-to-right
  const regex =
    /(?:(\w+)\.)?(\w+)\s+(?:(BETWEEN)\s+(\?|'[^']*')\s+AND\s+(\?|'[^']*')|(=|!=|<>|>=|<=|>|<)\s*(\?|'[^']*'|-?\d+(?:\.\d+)?))/gi;

  let match;
  while ((match = regex.exec(outerWhere)) !== null) {
    const alias = match[1] ? match[1].toLowerCase() : null;
    const col = match[2].toLowerCase();

    if (match[3]) {
      const low = parseSqlToken(match[4], params, paramCursor);
      const high = parseSqlToken(match[5], params, paramCursor);
      conditions.push({ alias, col, op: '>=', val: low });
      conditions.push({ alias, col, op: '<=', val: high });
    } else {
      const op = match[6];
      const val = parseSqlToken(match[7], params, paramCursor);
      conditions.push({ alias, col, op, val });
    }
  }

  return conditions;
}

const NUMERIC_COLUMNS = new Set([
  'id',
  'client_id',
  'invoice_id',
  'work_entry_id',
  'hours',
  'hourly_rate',
  'rate',
  'subtotal',
  'tax_rate',
  'tax_amount',
  'total',
  'amount',
  'next_invoice_number'
]);

const DATE_COLUMNS = new Set([
  'date',
  'period_start',
  'period_end',
  'issue_date',
  'due_date',
  'created_at',
  'updated_at'
]);

function matchesCondition(row, cond) {
  let rowVal = row[cond.col];
  let targetVal = cond.val;

  if (rowVal === undefined) {
    return true;
  }

  if (NUMERIC_COLUMNS.has(cond.col) && rowVal !== null && targetVal !== null) {
    rowVal = Number(rowVal);
    targetVal = Number(targetVal);
  } else if (
    DATE_COLUMNS.has(cond.col) &&
    typeof rowVal === 'string' &&
    typeof targetVal === 'string' &&
    targetVal.length === 10 &&
    rowVal.length > 10
  ) {
    rowVal = rowVal.slice(0, 10);
  }

  switch (cond.op) {
    case '=':
      return rowVal === targetVal;
    case '!=':
    case '<>':
      return rowVal !== targetVal;
    case '>=':
      return rowVal >= targetVal;
    case '<=':
      return rowVal <= targetVal;
    case '>':
      return rowVal > targetVal;
    case '<':
      return rowVal < targetVal;
    default:
      return true;
  }
}

function matchesAllConditions(row, conditions) {
  return conditions.every((cond) => matchesCondition(row, cond));
}

function cloneDeep(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function createMockDatabase() {
  let state = {
    users: [],
    clients: [],
    work_entries: [],
    user_settings: [],
    invoices: [],
    invoice_line_items: []
  };

  let seq = {
    clients: 1,
    work_entries: 1,
    invoices: 1,
    invoice_line_items: 1
  };

  let txSnapshot = null;
  let beforeInsertLineItemHook = null;

  function getActiveBilledWorkEntryIds() {
    const voidInvoiceIds = new Set(
      state.invoices.filter((inv) => inv.status === 'void').map((inv) => inv.id)
    );
    return new Set(
      state.invoice_line_items
        .filter((li) => !voidInvoiceIds.has(li.invoice_id))
        .map((li) => li.work_entry_id)
    );
  }

  function handleSelect(sql, params) {
    const normalized = normalizeSql(sql);
    const upper = normalized.toUpperCase();
    const isCount = /SELECT\s+COUNT\s*\(/i.test(normalized);
    const whereClause = extractWhereClause(normalized);

    // 1. SELECT FROM clients
    if (/FROM\s+clients\b/i.test(normalized) && !/FROM\s+work_entries\b/i.test(normalized) && !/FROM\s+invoices\b/i.test(normalized)) {
      const conditions = parseWhereConditions(whereClause, params);
      const rows = state.clients
        .filter((row) => matchesAllConditions(row, conditions))
        .map((row) => ({ ...row }));
      if (isCount) return [{ count: rows.length, 'COUNT(*)': rows.length }];
      return rows;
    }

    // 2. SELECT FROM work_entries
    if (/FROM\s+work_entries\b/i.test(normalized)) {
      const conditions = parseWhereConditions(whereClause, params);
      const excludesBilled =
        /invoice_line_items/i.test(normalized) &&
        (/IS\s+NULL/i.test(normalized) || /NOT\s+IN/i.test(normalized) || /NOT\s+EXISTS/i.test(normalized));

      const billedIds = excludesBilled ? getActiveBilledWorkEntryIds() : null;

      const rows = state.work_entries
        .filter((we) => {
          if (billedIds && billedIds.has(we.id)) return false;
          return matchesAllConditions(we, conditions);
        })
        .map((we) => {
          const client = state.clients.find((c) => c.id === we.client_id);
          return {
            ...we,
            ...(client ? { client_name: client.name } : {})
          };
        })
        .sort((a, b) => {
          if (a.date !== b.date) {
            return /ORDER\s+BY[^,]*DESC/i.test(normalized)
              ? b.date.localeCompare(a.date)
              : a.date.localeCompare(b.date);
          }
          return a.id - b.id;
        });

      if (isCount) return [{ count: rows.length, 'COUNT(*)': rows.length }];
      return rows;
    }

    // 3. SELECT FROM user_settings
    if (/FROM\s+user_settings\b/i.test(normalized)) {
      const conditions = parseWhereConditions(whereClause, params);
      const rows = state.user_settings
        .filter((row) => matchesAllConditions(row, conditions))
        .map((row) => ({ ...row }));
      if (isCount) return [{ count: rows.length, 'COUNT(*)': rows.length }];
      return rows;
    }

    // 4. SELECT FROM invoice_line_items
    if (/FROM\s+invoice_line_items\b/i.test(normalized)) {
      const conditions = parseWhereConditions(whereClause, params);
      const joinsInvoices = /JOIN\s+invoices\b/i.test(normalized);

      const rows = state.invoice_line_items
        .map((li) => {
          const inv = state.invoices.find((i) => i.id === li.invoice_id);
          return joinsInvoices && inv
            ? { ...li, status: inv.status, invoice_status: inv.status, invoice_number: inv.invoice_number, user_email: inv.user_email }
            : { ...li };
        })
        .filter((row) => {
          if (joinsInvoices && /status\s*(!=|<>)\s*'void'/i.test(normalized) && row.status === 'void') {
            return false;
          }
          return matchesAllConditions(row, conditions);
        })
        .sort((a, b) => {
          if (a.date && b.date && a.date !== b.date) {
            return a.date.localeCompare(b.date);
          }
          return a.id - b.id;
        });

      if (isCount) return [{ count: rows.length, 'COUNT(*)': rows.length }];
      return rows;
    }

    // 5. SELECT FROM invoices
    if (/FROM\s+invoices\b/i.test(normalized)) {
      const conditions = parseWhereConditions(whereClause, params);
      const rows = state.invoices
        .filter((inv) => matchesAllConditions(inv, conditions))
        .map((inv) => {
          const client = state.clients.find((c) => c.id === inv.client_id);
          return {
            ...inv,
            ...(client && !inv.client_name ? { client_name: client.name } : {})
          };
        })
        .sort((a, b) => b.id - a.id);

      if (isCount) return [{ count: rows.length, 'COUNT(*)': rows.length }];
      return rows;
    }

    // 6. SELECT FROM users
    if (/FROM\s+users\b/i.test(normalized)) {
      const conditions = parseWhereConditions(whereClause, params);
      return state.users.filter((u) => matchesAllConditions(u, conditions)).map((u) => ({ ...u }));
    }

    // Fallback
    if (upper.startsWith('SELECT')) {
      return [];
    }
    return [];
  }

  function handleInsert(normalized, params) {
    const isIgnore =
      /^INSERT\s+OR\s+IGNORE\b/i.test(normalized) ||
      /ON\s+CONFLICT\b.*\bDO\s+NOTHING\b/i.test(normalized);
    const isReplace = /^INSERT\s+OR\s+REPLACE\b/i.test(normalized);

    const withoutConflict = normalized.replace(/\s+ON\s+CONFLICT\b.+$/i, '');
    const match = withoutConflict.match(
      /^INSERT(?:\s+OR\s+(?:IGNORE|REPLACE))?\s+INTO\s+(\w+)\s*\(([^)]+)\)\s*VALUES\s*(.+)$/i
    );
    if (!match) {
      return { lastID: 0, changes: 0 };
    }

    const table = match[1].toLowerCase();
    const cols = match[2].split(',').map((c) => c.trim().replace(/[`"[\]]/g, '').toLowerCase());
    const valuesSection = match[3].trim();

    // Extract one or more (...) tuples
    const tuples = [];
    let depth = 0;
    let inQuote = false;
    let start = -1;
    for (let i = 0; i < valuesSection.length; i++) {
      const ch = valuesSection[i];
      if (ch === "'" && valuesSection[i - 1] !== '\\') {
        inQuote = !inQuote;
      } else if (!inQuote && ch === '(') {
        if (depth === 0) start = i + 1;
        depth++;
      } else if (!inQuote && ch === ')') {
        depth--;
        if (depth === 0 && start !== -1) {
          tuples.push(valuesSection.slice(start, i));
          start = -1;
        }
      }
    }

    const paramCursor = { index: 0 };
    let lastID = 0;
    let changes = 0;
    const now = new Date().toISOString();

    for (const tuple of tuples) {
      const tokens = splitTopLevel(tuple, ',');
      const row = {};
      cols.forEach((col, idx) => {
        row[col] = parseSqlToken(tokens[idx], params, paramCursor);
      });

      if (table === 'invoice_line_items') {
        if (typeof beforeInsertLineItemHook === 'function') {
          const hook = beforeInsertLineItemHook;
          beforeInsertLineItemHook = null;
          hook(row, state);
        }

        // Enforce UNIQUE(work_entry_id)
        if (row.work_entry_id !== null && row.work_entry_id !== undefined) {
          const exists = state.invoice_line_items.some(
            (li) => Number(li.work_entry_id) === Number(row.work_entry_id)
          );
          if (exists) {
            const err = new Error(
              'SQLITE_CONSTRAINT: UNIQUE constraint failed: invoice_line_items.work_entry_id'
            );
            err.code = 'SQLITE_CONSTRAINT';
            err.errno = 19;
            throw err;
          }
        }

        row.id = seq.invoice_line_items++;
        row.created_at = row.created_at || now;
        state.invoice_line_items.push(row);
        lastID = row.id;
        changes++;
      } else if (table === 'invoices') {
        if (
          row.invoice_number &&
          state.invoices.some(
            (i) => i.user_email === row.user_email && i.invoice_number === row.invoice_number
          )
        ) {
          const err = new Error(
            'SQLITE_CONSTRAINT: UNIQUE constraint failed: invoices.user_email, invoices.invoice_number'
          );
          err.code = 'SQLITE_CONSTRAINT';
          err.errno = 19;
          throw err;
        }
        row.id = seq.invoices++;
        row.status = row.status || 'draft';
        row.created_at = row.created_at || now;
        row.updated_at = row.updated_at || now;
        state.invoices.push(row);
        lastID = row.id;
        changes++;
      } else if (table === 'user_settings') {
        const existingIdx = state.user_settings.findIndex(
          (s) => s.user_email === row.user_email
        );
        if (existingIdx !== -1) {
          if (isIgnore) {
            continue;
          } else if (isReplace) {
            state.user_settings[existingIdx] = {
              invoice_prefix: 'INV',
              next_invoice_number: 1,
              ...row,
              updated_at: now
            };
            changes++;
          } else {
            const err = new Error(
              'SQLITE_CONSTRAINT: UNIQUE constraint failed: user_settings.user_email'
            );
            err.code = 'SQLITE_CONSTRAINT';
            err.errno = 19;
            throw err;
          }
        } else {
          state.user_settings.push({
            invoice_prefix: 'INV',
            next_invoice_number: 1,
            created_at: now,
            updated_at: now,
            ...row
          });
          changes++;
        }
      } else if (table === 'clients') {
        row.id = seq.clients++;
        row.created_at = row.created_at || now;
        row.updated_at = row.updated_at || now;
        state.clients.push(row);
        lastID = row.id;
        changes++;
      } else if (table === 'work_entries') {
        row.id = seq.work_entries++;
        row.created_at = row.created_at || now;
        row.updated_at = row.updated_at || now;
        state.work_entries.push(row);
        lastID = row.id;
        changes++;
      } else if (table === 'users') {
        if (!state.users.some((u) => u.email === row.email)) {
          state.users.push({ created_at: now, ...row });
          changes++;
        }
      }
    }

    return { lastID, changes };
  }

  function handleUpdate(normalized, params) {
    const match = normalized.match(/^UPDATE\s+(\w+)\s+SET\s+(.+?)(?:\s+WHERE\s+(.+))?$/i);
    if (!match) return { changes: 0 };

    const table = match[1].toLowerCase();
    const setClause = match[2].trim();
    const whereClause = match[3] ? match[3].trim() : '';

    const assignments = splitTopLevel(setClause, ',');
    const paramCursor = { index: 0 };

    // Resolve SET operations first (consumes leading params)
    const ops = assignments.map((assignment) => {
      const eqIdx = assignment.indexOf('=');
      const col = assignment.slice(0, eqIdx).trim().toLowerCase();
      const expr = assignment.slice(eqIdx + 1).trim();

      const incrMatch = expr.match(/^(\w+)\s*\+\s*(\d+)$/i);
      if (incrMatch && incrMatch[1].toLowerCase() === col) {
        return { col, type: 'increment', delta: Number(incrMatch[2]) };
      }
      return { col, type: 'set', value: parseSqlToken(expr, params, paramCursor) };
    });

    const conditions = parseWhereConditions(whereClause, params, paramCursor.index);
    const rows = state[table];
    if (!rows) return { changes: 0 };

    let changes = 0;
    for (const row of rows) {
      if (matchesAllConditions(row, conditions)) {
        for (const op of ops) {
          if (op.type === 'increment') {
            row[op.col] = Number(row[op.col] || 0) + op.delta;
          } else {
            row[op.col] = op.value;
          }
        }
        changes++;
      }
    }

    return { changes };
  }

  function handleDelete(normalized, params) {
    const match = normalized.match(/^DELETE\s+FROM\s+(\w+)(?:\s+WHERE\s+(.+))?$/i);
    if (!match) return { changes: 0 };

    const table = match[1].toLowerCase();
    const whereClause = match[2] ? match[2].trim() : '';
    const conditions = parseWhereConditions(whereClause, params);
    const rows = state[table];
    if (!rows) return { changes: 0 };

    const beforeLen = rows.length;
    const deletedIds = new Set();

    state[table] = rows.filter((row) => {
      const shouldDelete = matchesAllConditions(row, conditions);
      if (shouldDelete && row.id !== undefined) {
        deletedIds.add(row.id);
      }
      return !shouldDelete;
    });

    // Cascade delete invoice_line_items when an invoice is deleted
    if (table === 'invoices' && deletedIds.size > 0) {
      state.invoice_line_items = state.invoice_line_items.filter(
        (li) => !deletedIds.has(li.invoice_id)
      );
    }

    return { changes: beforeLen - state[table].length };
  }

  const db = {
    serialize: jest.fn((callback) => {
      if (typeof callback === 'function') callback();
    }),

    get: jest.fn((sql, paramsOrCb, maybeCb) => {
      const { params, cb } = resolveArgs(paramsOrCb, maybeCb);
      try {
        const rows = handleSelect(sql, params);
        cb(null, rows[0]);
      } catch (err) {
        cb(err);
      }
    }),

    all: jest.fn((sql, paramsOrCb, maybeCb) => {
      const { params, cb } = resolveArgs(paramsOrCb, maybeCb);
      try {
        const rows = handleSelect(sql, params);
        cb(null, rows);
      } catch (err) {
        cb(err);
      }
    }),

    run: jest.fn((sql, paramsOrCb, maybeCb) => {
      const { params, cb } = resolveArgs(paramsOrCb, maybeCb);
      const normalized = normalizeSql(sql);

      try {
        if (/^BEGIN(\s+(DEFERRED|IMMEDIATE|EXCLUSIVE))?(\s+TRANSACTION)?$/i.test(normalized)) {
          txSnapshot = { state: cloneDeep(state), seq: { ...seq } };
          cb.call({ lastID: 0, changes: 0 }, null);
          return;
        }
        if (/^COMMIT(\s+TRANSACTION)?$/i.test(normalized)) {
          txSnapshot = null;
          cb.call({ lastID: 0, changes: 0 }, null);
          return;
        }
        if (/^ROLLBACK(\s+TRANSACTION)?$/i.test(normalized)) {
          if (txSnapshot) {
            state = txSnapshot.state;
            seq = txSnapshot.seq;
            txSnapshot = null;
          }
          cb.call({ lastID: 0, changes: 0 }, null);
          return;
        }

        let result = { lastID: 0, changes: 0 };
        if (/^INSERT\b/i.test(normalized)) {
          result = handleInsert(normalized, params);
        } else if (/^UPDATE\b/i.test(normalized)) {
          result = handleUpdate(normalized, params);
        } else if (/^DELETE\b/i.test(normalized)) {
          result = handleDelete(normalized, params);
        }

        cb.call(result, null);
      } catch (err) {
        cb.call({ lastID: 0, changes: 0 }, err);
      }
    }),

    exec: jest.fn((sql, cb) => {
      db.run(sql, cb);
    }),

    // Test seeding and inspection helpers
    seedUser(email) {
      if (!state.users.some((u) => u.email === email)) {
        state.users.push({ email, created_at: new Date().toISOString() });
      }
    },

    seedClient(data) {
      const now = new Date().toISOString();
      const row = {
        id: data.id || seq.clients++,
        name: data.name || 'Acme Corp',
        description: data.description ?? null,
        department: data.department ?? null,
        email: data.email ?? 'billing@acme.example.com',
        billing_address: data.billing_address ?? data.address ?? '123 Main St, San Francisco, CA 94105',
        tax_id: data.tax_id ?? null,
        hourly_rate: data.hourly_rate !== undefined ? data.hourly_rate : 100,
        currency: data.currency || 'USD',
        user_email: data.user_email || 'user-a@example.com',
        created_at: data.created_at || now,
        updated_at: data.updated_at || now
      };
      if (row.id >= seq.clients) seq.clients = row.id + 1;
      state.clients.push(row);
      return row;
    },

    seedWorkEntry(data) {
      const now = new Date().toISOString();
      const row = {
        id: data.id || seq.work_entries++,
        client_id: data.client_id,
        user_email: data.user_email || 'user-a@example.com',
        hours: data.hours,
        description: data.description ?? 'Consulting work',
        date: data.date,
        created_at: data.created_at || now,
        updated_at: data.updated_at || now
      };
      if (row.id >= seq.work_entries) seq.work_entries = row.id + 1;
      state.work_entries.push(row);
      return row;
    },

    seedUserSettings(data) {
      const now = new Date().toISOString();
      const existingIdx = state.user_settings.findIndex(
        (s) => s.user_email === data.user_email
      );
      const row = {
        user_email: data.user_email,
        invoice_prefix: data.invoice_prefix || 'INV',
        next_invoice_number:
          data.next_invoice_number !== undefined ? data.next_invoice_number : 1,
        default_payment_terms_days: data.default_payment_terms_days ?? 30,
        business_name: data.business_name ?? data.company_name ?? 'Freelance Studio LLC',
        business_address: data.business_address ?? data.company_address ?? '456 Market St, San Francisco, CA 94105',
        created_at: now,
        updated_at: now
      };
      if (existingIdx !== -1) {
        state.user_settings[existingIdx] = row;
      } else {
        state.user_settings.push(row);
      }
      return row;
    },

    seedInvoice(data) {
      const now = new Date().toISOString();
      const row = {
        id: data.id || seq.invoices++,
        user_email: data.user_email || 'user-a@example.com',
        client_id: data.client_id,
        invoice_number: data.invoice_number,
        status: data.status || 'draft',
        period_start: data.period_start,
        period_end: data.period_end,
        due_date: data.due_date ?? null,
        client_name_snapshot: data.client_name_snapshot || 'Acme Corp',
        client_address_snapshot: data.client_address_snapshot ?? null,
        hourly_rate: data.hourly_rate ?? 100,
        currency: data.currency || 'USD',
        subtotal: data.subtotal ?? 0,
        tax_rate: data.tax_rate ?? 0,
        tax_amount: data.tax_amount ?? 0,
        total: data.total ?? 0,
        notes: data.notes ?? null,
        created_at: data.created_at || now,
        updated_at: data.updated_at || now
      };
      if (row.id >= seq.invoices) seq.invoices = row.id + 1;
      state.invoices.push(row);
      return row;
    },

    seedLineItem(data) {
      const now = new Date().toISOString();
      const row = {
        id: data.id || seq.invoice_line_items++,
        invoice_id: data.invoice_id,
        work_entry_id: data.work_entry_id,
        date: data.date || '2026-01-10',
        description: data.description ?? 'Consulting work',
        hours: data.hours,
        rate: data.rate ?? data.hourly_rate ?? 100,
        amount: data.amount,
        created_at: data.created_at || now
      };
      if (row.id >= seq.invoice_line_items) seq.invoice_line_items = row.id + 1;
      state.invoice_line_items.push(row);
      return row;
    },

    getTable(name) {
      return state[name] || [];
    },

    setBeforeInsertLineItemHook(fn) {
      beforeInsertLineItemHook = fn;
    }
  };

  return db;
}

module.exports = { createMockDatabase };
