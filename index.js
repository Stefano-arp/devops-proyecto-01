const telemetry = require('./telemetry');
const express = require('express');
const sqlite3 = require('sqlite3').verbose();
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const net = require('net');

const resources = [
  { route: 'items', table: 'items', fields: { name: 'text' } },
  { route: 'categories', table: 'categories', fields: { name: 'text', description: 'optionalText' } },
  { route: 'locations', table: 'locations', fields: { name: 'text', address: 'optionalText' } },
  { route: 'departments', table: 'departments', fields: { name: 'text', description: 'optionalText' } },
  { route: 'suppliers', table: 'suppliers', fields: { name: 'text', email: 'optionalText' } },
  { route: 'brands', table: 'brands', fields: { name: 'text' } },
  { route: 'units', table: 'units', fields: { name: 'text', symbol: 'optionalText' } },
  { route: 'projects', table: 'projects', fields: { name: 'text', description: 'optionalText' } },
  { route: 'loans', table: 'loans', fields: { item_id: 'itemRef', user_id: 'userRef', due_date: 'date' } },
  { route: 'reservations', table: 'reservations', fields: { item_id: 'itemRef', user_id: 'userRef', reserved_for: 'date' } },
  { route: 'maintenance-records', table: 'maintenance_records', fields: { item_id: 'itemRef', description: 'text', performed_at: 'date' } }
];

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ALLOWED_ROLES = new Set(['user', 'admin']);

function getJwtSecret() {
  return process.env.JWT_SECRET || 'devops-practica-secret-key';
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  const derived = crypto.scryptSync(password, salt, 64);
  const stored = Buffer.from(keyHex, 'hex');
  if (derived.length !== stored.length) return false;
  return crypto.timingSafeEqual(derived, stored);
}

function signToken(user) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(
    JSON.stringify({
      sub: user.id,
      username: user.username,
      email: user.email,
      role: user.role,
      iat: now,
      exp: now + 86400
    })
  ).toString('base64url');
  const signature = crypto
    .createHmac('sha256', getJwtSecret())
    .update(`${header}.${payload}`)
    .digest('base64url');
  return `${header}.${payload}.${signature}`;
}

function verifyToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, payload, signature] = parts;
  const expected = crypto
    .createHmac('sha256', getJwtSecret())
    .update(`${header}.${payload}`)
    .digest('base64url');
  const sigBuf = Buffer.from(signature);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) return null;
  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!decoded.exp || decoded.exp < Math.floor(Date.now() / 1000)) return null;
    return decoded;
  } catch (_) {
    return null;
  }
}

function sanitizeUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    email: row.email || null,
    role: row.role || 'user',
    created_at: row.created_at || null
  };
}

function run(db, sql, params = []) {
  return telemetry.withDbSpan('run', sql, () => new Promise((resolve, reject) => {
    db.run(sql, params, function (error) {
      if (error) reject(error);
      else resolve({ lastID: this.lastID, changes: this.changes });
    });
  }));
}

function get(db, sql, params = []) {
  return telemetry.withDbSpan('get', sql, () => new Promise((resolve, reject) => {
    db.get(sql, params, (error, row) => (error ? reject(error) : resolve(row)));
  }));
}

function all(db, sql, params = []) {
  return telemetry.withDbSpan('all', sql, () => new Promise((resolve, reject) => {
    db.all(sql, params, (error, rows) => (error ? reject(error) : resolve(rows)));
  }));
}

function createDatabase(filename) {
  if (filename !== ':memory:') fs.mkdirSync(path.dirname(filename), { recursive: true });
  const db = new sqlite3.Database(filename);
  const ready = (async () => {
    await run(db, 'PRAGMA foreign_keys = ON');
    await run(db, 'PRAGMA busy_timeout = 5000');
    await get(db, 'PRAGMA journal_mode = WAL');
    await run(db, 'CREATE TABLE IF NOT EXISTS items (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT)');
    await run(
      db,
      `CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL UNIQUE,
        email TEXT UNIQUE,
        password_hash TEXT,
        role TEXT NOT NULL DEFAULT 'user',
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`
    );
    const cols = await all(db, 'PRAGMA table_info(users)');
    const colNames = new Set(cols.map((c) => c.name));
    if (!colNames.has('email')) await run(db, 'ALTER TABLE users ADD COLUMN email TEXT');
    if (!colNames.has('password_hash')) await run(db, 'ALTER TABLE users ADD COLUMN password_hash TEXT');
    if (!colNames.has('role')) await run(db, "ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'user'");
    if (!colNames.has('created_at')) await run(db, 'ALTER TABLE users ADD COLUMN created_at TEXT');
    await run(db, 'CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username ON users(username)');
    await run(db, 'CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email ON users(email) WHERE email IS NOT NULL');

    for (const resource of resources.slice(1)) {
      const columns = Object.entries(resource.fields).map(([field, kind]) => {
        if (kind === 'itemRef') return `${field} INTEGER NOT NULL REFERENCES items(id) ON DELETE RESTRICT`;
        if (kind === 'userRef') return `${field} INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT`;
        return `${field} TEXT${kind === 'optionalText' ? '' : ' NOT NULL'}`;
      });
      await run(db, `CREATE TABLE IF NOT EXISTS ${resource.table} (id INTEGER PRIMARY KEY AUTOINCREMENT, ${columns.join(', ')})`);
    }

    const seedEmail = process.env.SEED_ADMIN_EMAIL || 'admin@devops.local';
    const seedUsername = process.env.SEED_ADMIN_USERNAME || 'admin';
    const seedPassword = process.env.SEED_ADMIN_PASSWORD || 'Admin123!';
    const existingAdmin = await get(db, 'SELECT id FROM users WHERE email = ? OR username = ?', [seedEmail, seedUsername]);
    if (!existingAdmin && process.env.SKIP_SEED_ADMIN !== 'true') {
      await run(
        db,
        'INSERT INTO users (username, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)',
        [seedUsername, seedEmail, hashPassword(seedPassword), 'admin', new Date().toISOString()]
      );
    }
  })();
  return { db, ready };
}

function parseId(value) {
  if (!/^[1-9]\d*$/.test(value)) return null;
  const number = Number(value);
  return Number.isSafeInteger(number) ? number : null;
}

function validateUserPayload(body, { requirePassword }) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: 'Se requiere un objeto JSON' };
  }
  const allowed = new Set(['username', 'email', 'password', 'role']);
  const unknown = Object.keys(body).find((key) => !allowed.has(key));
  if (unknown) return { error: `Campo no permitido: ${unknown}` };

  const username = typeof body.username === 'string' ? body.username.trim() : '';
  if (!username || username.length < 2 || username.length > 60) {
    return { error: 'username debe tener entre 2 y 60 caracteres' };
  }

  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (!email || !EMAIL_RE.test(email) || email.length > 120) {
    return { error: 'email debe tener un formato válido' };
  }

  const role = body.role === undefined ? 'user' : String(body.role).trim().toLowerCase();
  if (!ALLOWED_ROLES.has(role)) {
    return { error: 'role debe ser user o admin' };
  }

  const values = { username, email, role };
  if (requirePassword || (body.password !== undefined && body.password !== '')) {
    if (typeof body.password !== 'string' || body.password.length < 6 || body.password.length > 120) {
      return { error: 'password debe tener entre 6 y 120 caracteres' };
    }
    values.password_hash = hashPassword(body.password);
  }
  return { values };
}

function validateBody(body, resource) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'Se requiere un objeto JSON' };
  const fields = resource.fields;
  const unknown = Object.keys(body).find((key) => !Object.hasOwn(fields, key));
  if (unknown) return { error: `Campo no permitido: ${unknown}` };
  const values = {};
  for (const [field, kind] of Object.entries(fields)) {
    const value = body[field];
    if (kind === 'optionalText' && value === undefined) continue;
    if (kind === 'itemRef' || kind === 'userRef') {
      if (!Number.isSafeInteger(value) || value <= 0) return { error: `${field} debe ser un entero positivo` };
      values[field] = value;
    } else if (typeof value !== 'string' || !value.trim() || value.length > 200) {
      return { error: `${field} debe ser texto no vacío de hasta 200 caracteres` };
    } else if (kind === 'date') {
      const date = new Date(`${value}T00:00:00Z`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
        return { error: `${field} debe tener fecha válida YYYY-MM-DD` };
      }
      values[field] = value;
    } else {
      values[field] = value.trim();
    }
  }
  return { values };
}

function reply(res, status, data) {
  return res.status(status).json({ statusCode: status, data });
}

function handleError(res, error) {
  if (error.code === 'SQLITE_CONSTRAINT') {
    return reply(res, 409, [{ error: 'Conflicto de integridad: el registro ya existe o tiene dependencias' }]);
  }
  telemetry.emitLog('ERROR', 'Database operation failed', {
    event: 'db_error',
    error_message: error.message
  });
  return reply(res, 500, [{ error: 'Error interno del servidor' }]);
}

function createAuthMiddleware(db) {
  return async (req, res, next) => {
    const header = req.headers.authorization || '';
    if (!header.startsWith('Bearer ')) {
      return reply(res, 401, [{ error: 'Token de autenticación requerido' }]);
    }
    const decoded = verifyToken(header.slice(7).trim());
    if (!decoded) {
      return reply(res, 401, [{ error: 'Token inválido o expirado' }]);
    }
    try {
      const user = await get(db, 'SELECT id, username, email, role, created_at FROM users WHERE id = ?', [decoded.sub]);
      if (!user) return reply(res, 401, [{ error: 'Usuario no encontrado' }]);
      req.user = user;
      return next();
    } catch (error) {
      return handleError(res, error);
    }
  };
}

function createApp(db) {
  const app = express();
  const requireAuth = createAuthMiddleware(db);

  app.disable('x-powered-by');
  app.use(express.json());
  app.use(telemetry.telemetryMiddleware);
  app.use(express.static(path.join(__dirname, 'public')));

  app.get('/api/health', async (req, res) => {
    try {
      await get(db, 'SELECT 1 AS ok');
      return reply(res, 200, [{
        message: 'API operativa',
        version: process.env.APP_VERSION || 'local',
        timestamp: new Date().toISOString()
      }]);
    } catch (_) {
      return reply(res, 503, [{ error: 'Base de datos no disponible' }]);
    }
  });

  app.post('/api/auth/register', async (req, res) => {
    const checked = validateUserPayload(req.body, { requirePassword: true });
    if (checked.error) return reply(res, 400, [{ error: checked.error }]);
    const { username, email, password_hash, role } = checked.values;
    try {
      const result = await run(
        db,
        'INSERT INTO users (username, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)',
        [username, email, password_hash, role, new Date().toISOString()]
      );
      const user = sanitizeUser(await get(db, 'SELECT * FROM users WHERE id = ?', [result.lastID]));
      const token = signToken(user);
      telemetry.emitLog('INFO', 'User registered', { event: 'auth_register', user_id: user.id, username: user.username });
      return reply(res, 201, [{ token, user }]);
    } catch (error) {
      return handleError(res, error);
    }
  });

  app.post('/api/auth/login', async (req, res) => {
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return reply(res, 400, [{ error: 'Se requiere un objeto JSON' }]);
    }
    const identifier = String(body.identifier || body.email || body.username || '').trim();
    const password = typeof body.password === 'string' ? body.password : '';
    if (!identifier || !password) {
      return reply(res, 400, [{ error: 'Credenciales incompletas' }]);
    }
    try {
      const row = await get(
        db,
        'SELECT * FROM users WHERE lower(email) = lower(?) OR lower(username) = lower(?)',
        [identifier, identifier]
      );
      if (!row || !verifyPassword(password, row.password_hash)) {
        telemetry.emitLog('WARN', 'Failed login attempt', { event: 'auth_login_failed', identifier });
        return reply(res, 401, [{ error: 'Credenciales inválidas' }]);
      }
      const user = sanitizeUser(row);
      const token = signToken(user);
      telemetry.emitLog('INFO', 'User logged in', { event: 'auth_login_success', user_id: user.id, username: user.username });
      return reply(res, 200, [{ token, user }]);
    } catch (error) {
      return handleError(res, error);
    }
  });

  app.get('/api/auth/me', requireAuth, (req, res) => {
    return reply(res, 200, [sanitizeUser(req.user)]);
  });

  app.post('/api/auth/logout', requireAuth, (req, res) => {
    telemetry.emitLog('INFO', 'User logged out', { event: 'auth_logout', user_id: req.user.id });
    return reply(res, 200, [{ message: 'Sesión cerrada' }]);
  });

  app.get('/api/users', requireAuth, async (req, res) => {
    try {
      const rows = await all(db, 'SELECT id, username, email, role, created_at FROM users ORDER BY id');
      return reply(res, 200, rows.map(sanitizeUser));
    } catch (error) {
      return handleError(res, error);
    }
  });

  app.get('/api/users/:id', requireAuth, async (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return reply(res, 400, [{ error: 'ID inválido' }]);
    try {
      const row = await get(db, 'SELECT id, username, email, role, created_at FROM users WHERE id = ?', [id]);
      return row ? reply(res, 200, [sanitizeUser(row)]) : reply(res, 404, [{ error: 'Usuario no encontrado' }]);
    } catch (error) {
      return handleError(res, error);
    }
  });

  app.post('/api/users', requireAuth, async (req, res) => {
    const checked = validateUserPayload(req.body, { requirePassword: true });
    if (checked.error) return reply(res, 400, [{ error: checked.error }]);
    const { username, email, password_hash, role } = checked.values;
    try {
      const result = await run(
        db,
        'INSERT INTO users (username, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)',
        [username, email, password_hash, role, new Date().toISOString()]
      );
      const user = sanitizeUser(await get(db, 'SELECT * FROM users WHERE id = ?', [result.lastID]));
      telemetry.emitLog('INFO', 'User created', { event: 'user_created', user_id: user.id, actor_id: req.user.id });
      return reply(res, 201, [user]);
    } catch (error) {
      return handleError(res, error);
    }
  });

  app.put('/api/users/:id', requireAuth, async (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return reply(res, 400, [{ error: 'ID inválido' }]);
    const checked = validateUserPayload(req.body, { requirePassword: false });
    if (checked.error) return reply(res, 400, [{ error: checked.error }]);
    const fields = ['username = ?', 'email = ?', 'role = ?'];
    const params = [checked.values.username, checked.values.email, checked.values.role];
    if (checked.values.password_hash) {
      fields.push('password_hash = ?');
      params.push(checked.values.password_hash);
    }
    params.push(id);
    try {
      const result = await run(db, `UPDATE users SET ${fields.join(', ')} WHERE id = ?`, params);
      if (!result.changes) return reply(res, 404, [{ error: 'Usuario no encontrado' }]);
      const user = sanitizeUser(await get(db, 'SELECT * FROM users WHERE id = ?', [id]));
      telemetry.emitLog('INFO', 'User updated', { event: 'user_updated', user_id: id, actor_id: req.user.id });
      return reply(res, 200, [user]);
    } catch (error) {
      return handleError(res, error);
    }
  });

  app.delete('/api/users/:id', requireAuth, async (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return reply(res, 400, [{ error: 'ID inválido' }]);
    try {
      const result = await run(db, 'DELETE FROM users WHERE id = ?', [id]);
      if (!result.changes) return reply(res, 404, [{ error: 'Usuario no encontrado' }]);
      telemetry.emitLog('INFO', 'User deleted', { event: 'user_deleted', user_id: id, actor_id: req.user.id });
      return reply(res, 200, []);
    } catch (error) {
      return handleError(res, error);
    }
  });

  for (const resource of resources) {
    const base = `/api/${resource.route}`;
    app.get(base, async (req, res) => {
      try {
        return reply(res, 200, await all(db, `SELECT * FROM ${resource.table} ORDER BY id`));
      } catch (error) {
        return handleError(res, error);
      }
    });
    app.get(`${base}/:id`, async (req, res) => {
      const id = parseId(req.params.id);
      if (!id) return reply(res, 400, [{ error: 'ID inválido' }]);
      try {
        const row = await get(db, `SELECT * FROM ${resource.table} WHERE id = ?`, [id]);
        return row ? reply(res, 200, [row]) : reply(res, 404, [{ error: 'Recurso no encontrado' }]);
      } catch (error) {
        return handleError(res, error);
      }
    });
    app.post(base, async (req, res) => {
      const checked = validateBody(req.body, resource);
      if (checked.error) return reply(res, 400, [{ error: checked.error }]);
      const keys = Object.keys(checked.values);
      try {
        const result = await run(
          db,
          `INSERT INTO ${resource.table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`,
          Object.values(checked.values)
        );
        return reply(res, 201, [await get(db, `SELECT * FROM ${resource.table} WHERE id = ?`, [result.lastID])]);
      } catch (error) {
        return handleError(res, error);
      }
    });
    app.put(`${base}/:id`, async (req, res) => {
      const id = parseId(req.params.id);
      if (!id) return reply(res, 400, [{ error: 'ID inválido' }]);
      const checked = validateBody(req.body, resource);
      if (checked.error) return reply(res, 400, [{ error: checked.error }]);
      const keys = Object.keys(checked.values);
      if (!keys.length) return reply(res, 400, [{ error: 'No hay campos para actualizar' }]);
      try {
        const result = await run(
          db,
          `UPDATE ${resource.table} SET ${keys.map((key) => `${key} = ?`).join(', ')} WHERE id = ?`,
          [...Object.values(checked.values), id]
        );
        if (!result.changes) return reply(res, 404, [{ error: 'Recurso no encontrado' }]);
        return reply(res, 200, [await get(db, `SELECT * FROM ${resource.table} WHERE id = ?`, [id])]);
      } catch (error) {
        return handleError(res, error);
      }
    });
    app.delete(`${base}/:id`, async (req, res) => {
      const id = parseId(req.params.id);
      if (!id) return reply(res, 400, [{ error: 'ID inválido' }]);
      try {
        const result = await run(db, `DELETE FROM ${resource.table} WHERE id = ?`, [id]);
        return result.changes ? reply(res, 200, []) : reply(res, 404, [{ error: 'Recurso no encontrado' }]);
      } catch (error) {
        return handleError(res, error);
      }
    });
  }

  app.use((error, req, res, next) => {
    if (error instanceof SyntaxError && error.status === 400 && 'body' in error) {
      return reply(res, 400, [{ error: 'JSON inválido' }]);
    }
    telemetry.emitLog('ERROR', 'Unhandled HTTP error', {
      event: 'http_unhandled_error',
      error_message: error.message
    });
    return reply(res, 500, [{ error: 'Error interno del servidor' }]);
  });

  return app;
}

function createTcpServer(db) {
  return net.createServer((socket) => {
    socket.on('data', async (data) => {
      const command = data.toString().trim();
      const insert = command.match(/^{insert:(.+)}$/);
      if (insert) {
        let element;
        try {
          element = JSON.parse(insert[1]);
        } catch (_) {
          socket.write('Error: Formato JSON invalido\n');
          return;
        }
        if (!element || typeof element.name !== 'string' || !element.name.trim()) {
          socket.write('Error: JSON debe contener {"name":"valor"}\n');
          return;
        }
        try {
          const result = await run(db, 'INSERT INTO items (name) VALUES (?)', [element.name.trim()]);
          socket.write(JSON.stringify({ statusCode: 200, data: [{ id: result.lastID, name: element.name.trim() }] }) + '\n');
        } catch (_) {
          socket.write('Error: No se pudo guardar el item\n');
        }
        return;
      }
      const match = command.match(/^{get:([1-9]\d*)}$/);
      if (match) {
        try {
          const rows = await all(db, 'SELECT * FROM items WHERE id = ?', [match[1]]);
          socket.write(JSON.stringify({ statusCode: 200, data: rows }) + '\n');
        } catch (_) {
          socket.write('Error: No se pudo consultar el item\n');
        }
        return;
      }
      socket.write('Comando no valido. Ej: {insert:{"name":"Prueba TCP"}} o {get:1}\n');
    });
  });
}

async function start() {
  const filename = process.env.DB_PATH || path.join(process.cwd(), 'data', 'database.sqlite');
  const { db, ready } = createDatabase(filename);
  await ready;
  const port = Number(process.env.PORT || 3000);
  const httpServer = createApp(db).listen(port, '0.0.0.0', () => {
    telemetry.emitLog('INFO', `API listening on port ${port}`, { event: 'server_started', port });
    console.log(`API escuchando en ${port}`);
  });
  const tcpServer = process.env.ENABLE_TCP === 'true' ? createTcpServer(db) : null;
  if (tcpServer) tcpServer.listen(Number(process.env.TCP_PORT || 6061), '127.0.0.1');
  process.on('SIGTERM', () => {
    httpServer.close(async () => {
      await telemetry.shutdownTelemetry();
      if (tcpServer) tcpServer.close(() => db.close());
      else db.close();
    });
  });
}

if (require.main === module) {
  start().catch((error) => {
    console.error('No se pudo iniciar la API:', error);
    process.exitCode = 1;
  });
}

module.exports = { resources, createDatabase, createApp, createTcpServer };
