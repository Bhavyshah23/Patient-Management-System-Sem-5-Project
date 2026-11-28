const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { openDatabase, hashPassword, verifyPassword } = require('./db');

const PORT = Number(process.env.PORT) || 3000;
const ROOT = __dirname;
const SECRET = 'unity-health-demo-secret';
const db = openDatabase();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.map': 'application/json',
  '.txt': 'text/plain; charset=utf-8'
};

function send(res, status, body) {
  const payload = typeof body === 'string' ? body : JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': typeof body === 'string' ? 'text/plain; charset=utf-8' : 'application/json',
    'Cache-Control': 'no-store'
  });
  res.end(payload);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => {
      chunks.push(chunk);
      if (Buffer.concat(chunks).length > 1_000_000) {
        reject(new Error('Request is too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function signToken(user) {
  const body = Buffer.from(JSON.stringify({
    id: user.id,
    role: user.role,
    exp: Date.now() + 12 * 60 * 60 * 1000
  })).toString('base64url');
  const sig = crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verifyToken(token) {
  if (!token || !token.includes('.')) return null;
  const [body, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!payload.exp || payload.exp < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

function currentUser(req) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  const payload = verifyToken(token);
  if (!payload) return null;
  return db.prepare('SELECT id, name, username, email, role FROM users WHERE id = ?').get(payload.id) || null;
}

function publicUser(user) {
  return { id: user.id, name: user.name, username: user.username, email: user.email, role: user.role };
}

function homeFor(role) {
  if (role === 'admin') return '/Admin/dashboard.html';
  if (role === 'doctor') return '/Doctor/dashboard.html';
  return '/Patients/dashboard.html';
}

function monthKey(dateText) {
  return dateText.slice(0, 7);
}

function weekOfMonth(dateText) {
  const day = Number(dateText.slice(8, 10));
  return Math.min(4, Math.floor((day - 1) / 7) + 1);
}

function shiftMonth(date, amount) {
  return new Date(date.getFullYear(), date.getMonth() + amount, 1);
}

function labelMonth(date) {
  return date.toLocaleString('en-US', { month: 'short', year: 'numeric' });
}

function loadAppointments() {
  return db.prepare(`
    SELECT a.id, a.patient_id, a.doctor_id, a.date, a.time, a.department, a.reason, a.status,
           p.name AS patient_name, d.name AS doctor_name
    FROM appointments a
    JOIN users p ON p.id = a.patient_id
    JOIN users d ON d.id = a.doctor_id
    ORDER BY a.date, a.time
  `).all();
}

function countStatus(rows, status) {
  return rows.filter((row) => row.status === status).length;
}

function monthSeries(rows, today) {
  const months = [];
  for (let i = 4; i >= 0; i -= 1) months.push(shiftMonth(today, -i));
  return {
    labels: months.map(labelMonth),
    visits: months.map((month) => {
      const key = `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, '0')}`;
      return rows.filter((row) => monthKey(row.date) === key).length;
    })
  };
}

function weeklySeries(rows, month) {
  const labels = ['Week 1', 'Week 2', 'Week 3', 'Week 4'];
  return {
    labels,
    counts: labels.map((_, index) => rows.filter((row) => monthKey(row.date) === month && weekOfMonth(row.date) === index + 1).length)
  };
}

function statusSeries(rows) {
  return {
    labels: ['Pending', 'Confirmed', 'Completed'],
    data: ['Pending', 'Confirmed', 'Completed'].map((status) => countStatus(rows, status))
  };
}

function buildDashboard(user) {
  const today = new Date();
  const localToday = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const thisKey = localToday.slice(0, 7);
  const appointments = loadAppointments().filter((row) => row.status !== 'Cancelled');
  const messages = db.prepare(
    'SELECT from_name, body, created_at FROM messages WHERE user_id = ? ORDER BY id DESC LIMIT 5'
  ).all(user.id);
  const updatedAt = today.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });

  if (user.role === 'admin') {
    const doctorMap = new Map();
    appointments.forEach((row) => {
      if (!doctorMap.has(row.doctor_name)) doctorMap.set(row.doctor_name, new Set());
      doctorMap.get(row.doctor_name).add(row.patient_id);
    });
    const patientCount = db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'patient'").get().n;
    const newPatients = db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'patient' AND created_at LIKE ?").get(thisKey + '%').n;
    return {
      welcome: user.name,
      updatedAt,
      stats: {
        today: appointments.filter((row) => row.date === localToday).length,
        pending: countStatus(appointments, 'Pending'),
        patients: patientCount,
        newPatients,
        doctors: db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'doctor'").get().n,
        lowStock: db.prepare('SELECT COUNT(*) AS n FROM medications WHERE stock < 30').get().n
      },
      today: appointments.filter((row) => row.date === localToday).map(presentAppointment),
      upcoming: appointments.filter((row) => row.date > localToday).slice(0, 5).map(presentAppointment),
      stock: db.prepare('SELECT name, stock FROM medications ORDER BY stock ASC').all(),
      messages,
      monthly: monthSeries(appointments, today),
      doctors: {
        labels: Array.from(doctorMap.keys()),
        counts: Array.from(doctorMap.values()).map((set) => set.size)
      },
      weekly: weeklySeries(appointments, thisKey),
      status: statusSeries(appointments)
    };
  }

  if (user.role === 'doctor') {
    const mine = appointments.filter((row) => row.doctor_id === user.id);
    const thisMonthRows = mine.filter((row) => monthKey(row.date) === thisKey);
    return {
      welcome: user.name,
      updatedAt,
      stats: {
        today: mine.filter((row) => row.date === localToday).length,
        pending: countStatus(mine, 'Pending'),
        confirmed: countStatus(mine, 'Confirmed'),
        patientsThisMonth: new Set(thisMonthRows.map((row) => row.patient_id)).size
      },
      today: mine.filter((row) => row.date === localToday).map(presentAppointment),
      upcoming: mine.filter((row) => row.date > localToday).slice(0, 5).map(presentAppointment),
      meetings: db.prepare('SELECT title, when_text FROM meetings WHERE doctor_id = ?').all(user.id),
      messages,
      weekly: weeklySeries(mine, thisKey),
      status: statusSeries(mine)
    };
  }

  const mine = loadAppointments().filter((row) => row.patient_id === user.id);
  const upcoming = mine.filter((row) => row.date >= localToday && row.status !== 'Cancelled');
  const vitals = db.prepare(
    'SELECT recorded_on, blood_pressure, heart_rate, weight_kg, blood_sugar, temperature, hdl, ldl FROM vitals WHERE patient_id = ? ORDER BY recorded_on'
  ).all(user.id);
  const latest = vitals[vitals.length - 1] || null;
  return {
    welcome: user.name,
    updatedAt,
    next: upcoming[0] ? presentAppointment(upcoming[0]) : null,
    appointments: upcoming.slice(0, 5).map(presentAppointment),
    prescriptions: db.prepare('SELECT name, dosage, instructions FROM prescriptions WHERE patient_id = ?').all(user.id),
    messages,
    latest,
    vitals
  };
}

function presentAppointment(row) {
  return {
    id: row.id,
    date: row.date,
    time: row.time,
    doctor: row.doctor_name,
    patient: row.patient_name,
    reason: row.reason,
    status: row.status,
    department: row.department
  };
}

function visibleAppointments(user) {
  const rows = loadAppointments();
  if (user.role === 'doctor') return rows.filter((row) => row.doctor_id === user.id);
  if (user.role === 'patient') return rows.filter((row) => row.patient_id === user.id);
  return rows;
}

function clean(value) {
  return String(value || '').trim();
}

async function handleApi(req, res, pathname) {
  const user = currentUser(req);
  let body = {};
  if (req.method === 'POST' || req.method === 'PUT') body = await readBody(req);

  if (req.method === 'POST' && pathname === '/api/login') {
    const username = clean(body.username);
    const password = String(body.password || '');
    const role = clean(body.role);
    const account = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
    if (!account || !verifyPassword(password, account.password_hash)) {
      return send(res, 401, { message: 'Wrong username or password' });
    }
    if (role && account.role !== role) {
      return send(res, 401, { message: `This account is a ${account.role} account. Use the ${account.role} login.` });
    }
    return send(res, 200, {
      token: signToken(account),
      user: publicUser(account),
      redirect: homeFor(account.role)
    });
  }

  if (req.method === 'POST' && pathname === '/api/signup') {
    const name = clean(body.name);
    const username = clean(body.username);
    const email = clean(body.email);
    const password = String(body.password || '');
    if (!name || !username || !email || password.length < 6) {
      return send(res, 400, { message: 'Name, username, email, and a password of at least 6 characters are required' });
    }
    try {
      const info = db.prepare(
        'INSERT INTO users (name, username, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      ).run(name, username, email, hashPassword(password), 'patient', new Date().toISOString().slice(0, 10));
      const account = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(info.lastInsertRowid));
      return send(res, 201, { token: signToken(account), user: publicUser(account), redirect: homeFor('patient') });
    } catch {
      return send(res, 409, { message: 'That username or email is already registered' });
    }
  }

  if (req.method === 'POST' && pathname === '/api/forgot-password') {
    const username = clean(body.username);
    const email = clean(body.email);
    const password = String(body.password || '');
    if (password.length < 6) return send(res, 400, { message: 'Use a password of at least 6 characters' });
    const account = db.prepare('SELECT * FROM users WHERE username = ? AND email = ?').get(username, email);
    if (!account) return send(res, 404, { message: 'No account matches that username and email' });
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(password), account.id);
    return send(res, 200, { message: 'Password updated. You can log in now.' });
  }

  if (req.method === 'POST' && pathname === '/api/contact') {
    const name = clean(body.name);
    const email = clean(body.email);
    const subject = clean(body.subject);
    const message = clean(body.message);
    if (!name || !email || !subject || !message) return send(res, 400, { message: 'Please fill in every field' });
    const admin = db.prepare("SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1").get();
    if (admin) {
      db.prepare('INSERT INTO messages (user_id, from_name, body, created_at) VALUES (?, ?, ?, ?)').run(
        admin.id,
        name,
        `${subject} (${email}): ${message}`,
        new Date().toISOString()
      );
    }
    return send(res, 200, { message: 'Message sent' });
  }

  if (!user) return send(res, 401, { message: 'Please log in' });

  if (req.method === 'GET' && pathname === '/api/me') {
    return send(res, 200, { user });
  }

  if (req.method === 'GET' && pathname === '/api/dashboard') {
    return send(res, 200, buildDashboard(user));
  }

  if (req.method === 'GET' && pathname === '/api/doctors') {
    return send(res, 200, db.prepare("SELECT id, name FROM users WHERE role = 'doctor' ORDER BY name").all());
  }

  if (req.method === 'GET' && pathname === '/api/patients') {
    if (user.role !== 'admin') return send(res, 403, { message: 'Only an admin can list patients' });
    return send(res, 200, db.prepare("SELECT id, name, email FROM users WHERE role = 'patient' ORDER BY name").all());
  }

  if (pathname === '/api/users') {
    if (user.role !== 'admin') return send(res, 403, { message: 'Only an admin can manage users' });
    if (req.method === 'GET') {
      return send(res, 200, db.prepare('SELECT id, name, username, email, role FROM users ORDER BY id').all());
    }
    if (req.method === 'POST') {
      const name = clean(body.name);
      const username = clean(body.username);
      const email = clean(body.email);
      const role = clean(body.role);
      const password = String(body.password || '');
      if (!['admin', 'doctor', 'patient'].includes(role)) return send(res, 400, { message: 'Choose a valid role' });
      if (!name || !username || !email || password.length < 6) {
        return send(res, 400, { message: 'Name, username, email, and a password of at least 6 characters are required' });
      }
      try {
        const info = db.prepare(
          'INSERT INTO users (name, username, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)'
        ).run(name, username, email, hashPassword(password), role, new Date().toISOString().slice(0, 10));
        return send(res, 201, { id: Number(info.lastInsertRowid), name, username, email, role });
      } catch {
        return send(res, 409, { message: 'That username or email is already used' });
      }
    }
  }

  const userMatch = pathname.match(/^\/api\/users\/(\d+)$/);
  if (userMatch) {
    if (user.role !== 'admin') return send(res, 403, { message: 'Only an admin can manage users' });
    const id = Number(userMatch[1]);
    const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    if (!existing) return send(res, 404, { message: 'User not found' });
    if (req.method === 'PUT') {
      const name = clean(body.name);
      const username = clean(body.username);
      const email = clean(body.email);
      const role = clean(body.role);
      const password = String(body.password || '');
      if (!['admin', 'doctor', 'patient'].includes(role)) return send(res, 400, { message: 'Choose a valid role' });
      if (!name || !username || !email) return send(res, 400, { message: 'Name, username, and email are required' });
      if (existing.role === 'admin' && role !== 'admin') {
        const admins = db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'").get().n;
        if (admins <= 1) return send(res, 400, { message: 'Keep at least one admin account' });
      }
      try {
        if (password) {
          if (password.length < 6) return send(res, 400, { message: 'Password must be at least 6 characters' });
          db.prepare('UPDATE users SET name = ?, username = ?, email = ?, role = ?, password_hash = ? WHERE id = ?')
            .run(name, username, email, role, hashPassword(password), id);
        } else {
          db.prepare('UPDATE users SET name = ?, username = ?, email = ?, role = ? WHERE id = ?')
            .run(name, username, email, role, id);
        }
      } catch {
        return send(res, 409, { message: 'That username or email is already used' });
      }
      return send(res, 200, { id, name, username, email, role });
    }
    if (req.method === 'DELETE') {
      if (id === user.id) return send(res, 400, { message: 'You cannot delete the account you are using' });
      if (existing.role === 'admin') {
        const admins = db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'").get().n;
        if (admins <= 1) return send(res, 400, { message: 'Keep at least one admin account' });
      }
      const used = db.prepare('SELECT COUNT(*) AS n FROM appointments WHERE patient_id = ? OR doctor_id = ?').get(id, id).n;
      if (used) return send(res, 400, { message: 'Cancel this person\'s appointments before deleting the account' });
      db.prepare('DELETE FROM messages WHERE user_id = ?').run(id);
      db.prepare('DELETE FROM vitals WHERE patient_id = ?').run(id);
      db.prepare('DELETE FROM prescriptions WHERE patient_id = ?').run(id);
      db.prepare('DELETE FROM meetings WHERE doctor_id = ?').run(id);
      db.prepare('DELETE FROM users WHERE id = ?').run(id);
      return send(res, 200, { ok: true });
    }
  }

  if (pathname === '/api/medications') {
    if (user.role !== 'admin') return send(res, 403, { message: 'Only an admin can manage medicines' });
    if (req.method === 'GET') return send(res, 200, db.prepare('SELECT id, name, price, stock FROM medications ORDER BY id').all());
    if (req.method === 'POST') {
      const name = clean(body.name);
      const price = Number(body.price);
      const stock = Number(body.stock);
      if (!name || !(price >= 0) || !Number.isInteger(stock) || stock < 0) {
        return send(res, 400, { message: 'Enter a name, price, and whole-number stock' });
      }
      const info = db.prepare('INSERT INTO medications (name, price, stock) VALUES (?, ?, ?)').run(name, price, stock);
      return send(res, 201, { id: Number(info.lastInsertRowid), name, price, stock });
    }
  }

  const medMatch = pathname.match(/^\/api\/medications\/(\d+)$/);
  if (medMatch) {
    if (user.role !== 'admin') return send(res, 403, { message: 'Only an admin can manage medicines' });
    const id = Number(medMatch[1]);
    if (!db.prepare('SELECT id FROM medications WHERE id = ?').get(id)) return send(res, 404, { message: 'Medicine not found' });
    if (req.method === 'PUT') {
      const name = clean(body.name);
      const price = Number(body.price);
      const stock = Number(body.stock);
      if (!name || !(price >= 0) || !Number.isInteger(stock) || stock < 0) {
        return send(res, 400, { message: 'Enter a name, price, and whole-number stock' });
      }
      db.prepare('UPDATE medications SET name = ?, price = ?, stock = ? WHERE id = ?').run(name, price, stock, id);
      return send(res, 200, { id, name, price, stock });
    }
    if (req.method === 'DELETE') {
      db.prepare('DELETE FROM medications WHERE id = ?').run(id);
      return send(res, 200, { ok: true });
    }
  }

  if (pathname === '/api/appointments') {
    if (req.method === 'GET') return send(res, 200, visibleAppointments(user).map(presentAppointment));
    if (req.method === 'POST') {
      if (user.role === 'doctor') return send(res, 403, { message: 'Doctors review appointments. Patients and admins book them.' });
      const doctorId = Number(body.doctorId);
      const patientId = user.role === 'admin' ? Number(body.patientId) : user.id;
      const date = clean(body.date);
      const time = clean(body.time).slice(0, 5);
      const department = clean(body.department);
      const reason = clean(body.reason) || 'Consultation';
      if (!doctorId || !patientId || !date || !time || !department) {
        return send(res, 400, { message: 'Choose a doctor, date, time, and department' });
      }
      const doctor = db.prepare("SELECT id FROM users WHERE id = ? AND role = 'doctor'").get(doctorId);
      const patient = db.prepare("SELECT id FROM users WHERE id = ? AND role = 'patient'").get(patientId);
      if (!doctor || !patient) return send(res, 400, { message: 'Choose a valid doctor and patient' });
      const localToday = new Date();
      const todayText = `${localToday.getFullYear()}-${String(localToday.getMonth() + 1).padStart(2, '0')}-${String(localToday.getDate()).padStart(2, '0')}`;
      if (date < todayText) return send(res, 400, { message: 'Choose today or a future date' });
      const clash = db.prepare(
        "SELECT id FROM appointments WHERE doctor_id = ? AND date = ? AND time = ? AND status != 'Cancelled'"
      ).get(doctorId, date, time);
      if (clash) return send(res, 409, { message: 'That doctor is already booked at this time' });
      const info = db.prepare(
        'INSERT INTO appointments (patient_id, doctor_id, date, time, department, reason, status) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).run(patientId, doctorId, date, time, department, reason, 'Pending');
      return send(res, 201, { id: Number(info.lastInsertRowid) });
    }
  }

  const appointmentMatch = pathname.match(/^\/api\/appointments\/(\d+)$/);
  if (appointmentMatch && req.method === 'PUT') {
    const id = Number(appointmentMatch[1]);
    const row = db.prepare('SELECT * FROM appointments WHERE id = ?').get(id);
    if (!row) return send(res, 404, { message: 'Appointment not found' });
    const allowed = user.role === 'admin' || (user.role === 'doctor' && row.doctor_id === user.id) || (user.role === 'patient' && row.patient_id === user.id);
    if (!allowed) return send(res, 403, { message: 'You cannot change this appointment' });
    const status = clean(body.status);
    if (user.role === 'patient' && status !== 'Cancelled') {
      return send(res, 403, { message: 'Patients can cancel an appointment' });
    }
    if (!['Pending', 'Confirmed', 'Cancelled', 'Completed'].includes(status)) {
      return send(res, 400, { message: 'Unknown status' });
    }
    db.prepare('UPDATE appointments SET status = ? WHERE id = ?').run(status, id);
    return send(res, 200, { ok: true });
  }

  return send(res, 404, { message: 'Not found' });
}

function serveStatic(req, res, pathname) {
  const requested = pathname === '/' ? '/index.html' : pathname;
  let filePath;
  try {
    filePath = path.normalize(path.join(ROOT, decodeURIComponent(requested)));
  } catch {
    return send(res, 400, { message: 'Bad path' });
  }
  const relative = path.relative(ROOT, filePath);
  if (relative.startsWith('..') || path.isAbsolute(relative) || relative === 'data' || relative.startsWith('data' + path.sep)) {
    return send(res, 403, { message: 'Forbidden' });
  }
  fs.readFile(filePath, (error, content) => {
    if (error) return send(res, 404, { message: 'Not found' });
    const type = MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
    res.end(content);
  });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (url.pathname.startsWith('/api/')) {
    handleApi(req, res, url.pathname).catch((error) => {
      send(res, 400, { message: error.message || 'Request failed' });
    });
    return;
  }
  serveStatic(req, res, url.pathname);
});

server.listen(PORT, () => {
  console.log(`Unity Health Center is running at http://localhost:${PORT}`);
});
