const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');

const dataDir = path.join(__dirname, 'data');
const dbPath = path.join(dataDir, 'hospital.db');

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(String(password), salt, 32).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, hash] = stored.split(':');
  const next = crypto.scryptSync(String(password), salt, 32);
  const current = Buffer.from(hash, 'hex');
  if (current.length !== next.length) return false;
  return crypto.timingSafeEqual(current, next);
}

function ymd(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function addDays(date, days) {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

function addMonths(date, months) {
  const next = new Date(date);
  next.setMonth(next.getMonth() + months);
  return next;
}

function openDatabase() {
  fs.mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      username TEXT NOT NULL UNIQUE,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('admin', 'doctor', 'patient')),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS appointments (
      id INTEGER PRIMARY KEY,
      patient_id INTEGER NOT NULL,
      doctor_id INTEGER NOT NULL,
      date TEXT NOT NULL,
      time TEXT NOT NULL,
      department TEXT NOT NULL,
      reason TEXT NOT NULL,
      status TEXT NOT NULL,
      FOREIGN KEY(patient_id) REFERENCES users(id),
      FOREIGN KEY(doctor_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS medications (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      price REAL NOT NULL,
      stock INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS prescriptions (
      id INTEGER PRIMARY KEY,
      patient_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      dosage TEXT NOT NULL,
      instructions TEXT NOT NULL,
      FOREIGN KEY(patient_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY,
      user_id INTEGER NOT NULL,
      from_name TEXT NOT NULL,
      body TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY(user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS vitals (
      id INTEGER PRIMARY KEY,
      patient_id INTEGER NOT NULL,
      recorded_on TEXT NOT NULL,
      blood_pressure INTEGER NOT NULL,
      heart_rate INTEGER NOT NULL,
      weight_kg REAL NOT NULL,
      blood_sugar INTEGER NOT NULL,
      temperature REAL NOT NULL,
      hdl INTEGER NOT NULL,
      ldl INTEGER NOT NULL,
      FOREIGN KEY(patient_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS meetings (
      id INTEGER PRIMARY KEY,
      doctor_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      when_text TEXT NOT NULL,
      FOREIGN KEY(doctor_id) REFERENCES users(id)
    );
  `);

  const count = db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
  if (count === 0) seed(db);
  return db;
}

function seed(db) {
  const today = new Date();
  const insertUser = db.prepare(
    'INSERT INTO users (name, username, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  );
  const insertAppointment = db.prepare(
    'INSERT INTO appointments (patient_id, doctor_id, date, time, department, reason, status) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );
  const insertMed = db.prepare('INSERT INTO medications (name, price, stock) VALUES (?, ?, ?)');
  const insertRx = db.prepare(
    'INSERT INTO prescriptions (patient_id, name, dosage, instructions) VALUES (?, ?, ?, ?)'
  );
  const insertMessage = db.prepare(
    'INSERT INTO messages (user_id, from_name, body, created_at) VALUES (?, ?, ?, ?)'
  );
  const insertVital = db.prepare(
    `INSERT INTO vitals
      (patient_id, recorded_on, blood_pressure, heart_rate, weight_kg, blood_sugar, temperature, hdl, ldl)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const insertMeeting = db.prepare(
    'INSERT INTO meetings (doctor_id, title, when_text) VALUES (?, ?, ?)'
  );

  const people = [
    ['Meet Patel', 'admin', 'admin@unity.health', 'admin123', 'admin', ymd(addMonths(today, -6))],
    ['Dr. Smith', 'doctor', 'smith@unity.health', 'doctor123', 'doctor', ymd(addMonths(today, -8))],
    ['Dr. Doe', 'drdoe', 'doe@unity.health', 'doctor123', 'doctor', ymd(addMonths(today, -8))],
    ['Dr. Lee', 'drlee', 'lee@unity.health', 'doctor123', 'doctor', ymd(addMonths(today, -5))],
    ['Harsh Patel', 'patient', 'harsh@unity.health', 'patient123', 'patient', ymd(addMonths(today, -4))],
    ['Riya Shah', 'riya', 'riya@unity.health', 'patient123', 'patient', ymd(addMonths(today, -3))],
    ['Aarav Mehta', 'aarav', 'aarav@unity.health', 'patient123', 'patient', ymd(today)],
    ['Neha Joshi', 'neha', 'neha@unity.health', 'patient123', 'patient', ymd(addDays(today, -2))]
  ];

  const ids = {};
  db.exec('BEGIN');
  try {
    for (const person of people) {
      const info = insertUser.run(person[0], person[1], person[2], hashPassword(person[3]), person[4], person[5]);
      ids[person[1]] = Number(info.lastInsertRowid);
    }

    const doctors = [
      { id: ids.doctor, department: 'Surgical' },
      { id: ids.drdoe, department: 'Psychology' },
      { id: ids.drlee, department: 'Orthopedic' }
    ];
    const patients = [ids.patient, ids.riya, ids.aarav, ids.neha];
    const reasons = ['Checkup', 'Follow-up', 'Consultation', 'Lab review'];
    const times = ['09:00', '10:30', '14:00', '16:15'];

    for (let monthOffset = -4; monthOffset <= 0; monthOffset += 1) {
      for (let week = 0; week < 4; week += 1) {
        const when = addDays(addMonths(today, monthOffset), week * 7 - 10);
        const doctor = doctors[(week + Math.abs(monthOffset)) % doctors.length];
        const patientId = patients[(week + Math.abs(monthOffset)) % patients.length];
        const status = when < addDays(today, -1) ? 'Completed' : 'Confirmed';
        insertAppointment.run(
          patientId,
          doctor.id,
          ymd(when),
          times[week],
          doctor.department,
          reasons[week],
          status
        );
      }
    }

    insertAppointment.run(ids.patient, ids.doctor, ymd(today), '10:00', 'Surgical', 'Checkup', 'Pending');
    insertAppointment.run(ids.riya, ids.doctor, ymd(today), '14:00', 'Surgical', 'Follow-up', 'Confirmed');
    insertAppointment.run(ids.patient, ids.drdoe, ymd(addDays(today, 5)), '11:30', 'Psychology', 'Consultation', 'Pending');
    insertAppointment.run(ids.neha, ids.drlee, ymd(addDays(today, 12)), '09:30', 'Orthopedic', 'Follow-up', 'Confirmed');
    insertAppointment.run(ids.aarav, ids.doctor, ymd(addDays(today, 2)), '15:00', 'Surgical', 'New patient visit', 'Pending');

    [
      ['Paracetamol', 19.99, 75],
      ['Dolo 650', 14.99, 120],
      ['Vitamin D', 49.99, 150],
      ['Motlas', 9.99, 200],
      ['Pandol', 29.99, 18]
    ].forEach((row) => insertMed.run(...row));

    insertRx.run(ids.patient, 'Paracetamol', '500 mg', 'Take 1 tablet if you have fever');
    insertRx.run(ids.patient, 'Vitamin D', '1000 IU', 'Take 1 tablet daily with food');
    insertRx.run(ids.riya, 'Dolo 650', '650 mg', 'Take 1 tablet after food');

    insertMessage.run(ids.admin, 'Dr. Smith', 'I am fully booked this afternoon. Please move new surgical visits to tomorrow.', new Date().toISOString());
    insertMessage.run(ids.admin, 'Pharmacy', 'Pandol stock is down to 18 boxes.', new Date().toISOString());
    insertMessage.run(ids.doctor, 'Harsh Patel', 'Please confirm if the 10:00 checkup can stay today.', new Date().toISOString());
    insertMessage.run(ids.doctor, 'Reception', 'Two follow-ups are waiting for lab reports.', new Date().toISOString());
    insertMessage.run(ids.patient, 'Dr. Smith', 'Your checkup is on the list for today. Bring your previous prescription.', new Date().toISOString());
    insertMessage.run(ids.patient, 'Pharmacy', 'Vitamin D refill is ready at the counter.', new Date().toISOString());

    const weights = [70, 69.4, 69, 68.6];
    const pressures = [120, 118, 124, 121, 119];
    const hearts = [72, 76, 70, 74, 73];
    const sugars = [88, 92, 85, 97, 90];
    for (let i = 0; i < 5; i += 1) {
      insertVital.run(
        ids.patient,
        ymd(addDays(today, i - 4)),
        pressures[i],
        hearts[i],
        weights[Math.min(i, weights.length - 1)],
        sugars[i],
        i === 3 ? 99.4 : 98.4,
        58,
        104
      );
    }

    insertMeeting.run(ids.doctor, 'Department conference', 'Today, 5:00 PM');
    insertMeeting.run(ids.doctor, 'HOD review', 'Tomorrow, 9:00 AM');
    insertMeeting.run(ids.drdoe, 'Team huddle', 'Today, 1:00 PM');
    insertMeeting.run(ids.drlee, 'Surgery planning', 'Friday, 8:30 AM');

    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

module.exports = {
  openDatabase,
  hashPassword,
  verifyPassword
};
