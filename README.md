# Unity Health Center

Semester 5 patient management system. Staff and patients sign in, book appointments, and manage users and medicines. Records are stored in a local SQLite database.

Repository: [Patient-Management-System-Sem-5-Project](https://github.com/Bhavyshah23/Patient-Management-System-Sem-5-Project)

The public home page layout is based on the BootstrapMade Medicio template. The login, dashboards, and records are the project application.

## Run it

You need Node.js 22 or newer. PHP and MySQL are not required.

```bash
node server.js
```

Open [http://localhost:3000](http://localhost:3000).

The database file is created at `data/hospital.db` the first time the server starts. That file is listed in `.gitignore`. Delete it if you want the original demo records again.

## Demo accounts

| Role | Username | Password |
| --- | --- | --- |
| Admin | admin | admin123 |
| Doctor | doctor | doctor123 |
| Patient | patient | patient123 |

Other seeded doctors: `drdoe` and `drlee`, both with password `doctor123`. Other patients: `riya`, `aarav`, and `neha`, all with password `patient123`.

Patients can also create an account from the sign-up page. Forgot password matches the username and email, then saves a new password. It does not send email.

## What each role can do

- **Admin:** dashboard, users, medicines, all appointments, and booking for a patient. Messages from the home-page contact form appear on the admin dashboard.
- **Doctor:** today's appointments, meetings, messages, and confirm, complete, or cancel their own appointments.
- **Patient:** upcoming visits, prescriptions, health charts, booking, and cancellation.

Pages are grouped by role: `Admin`, `Doctor`, `Patients`, and `Appointments`.
