const adminBtn = document.getElementById('admin-btn');
const doctorBtn = document.getElementById('doctor-btn');
const patientBtn = document.getElementById('patient-btn');
const adminForm = document.getElementById('admin-form');
const doctorForm = document.getElementById('doctor-form');
const patientForm = document.getElementById('patient-form');

function showLoginForm(formId) {
  adminForm.style.display = 'none';
  doctorForm.style.display = 'none';
  patientForm.style.display = 'none';
  document.getElementById(formId).style.display = 'flex';
}

adminBtn.addEventListener('click', () => showLoginForm('admin-form'));
doctorBtn.addEventListener('click', () => showLoginForm('doctor-form'));
patientBtn.addEventListener('click', () => showLoginForm('patient-form'));

async function submitLogin(event, role, usernameId, passwordId) {
  event.preventDefault();
  const username = document.getElementById(usernameId).value.trim();
  const password = document.getElementById(passwordId).value;
  try {
    const result = await PMS.api('/api/login', {
      method: 'POST',
      body: { username, password, role }
    });
    localStorage.setItem('pms_token', result.token);
    localStorage.setItem('pms_user', JSON.stringify(result.user));
    window.location.href = result.redirect;
  } catch (error) {
    const offline = error.message === 'Failed to fetch';
    alert(offline
      ? 'The app server is not running. Start it with: node server.js'
      : error.message);
  }
}

document.getElementById('admin-form').addEventListener('submit', (event) => {
  submitLogin(event, 'admin', 'admin-username', 'admin-password');
});

document.getElementById('doctor-form').addEventListener('submit', (event) => {
  submitLogin(event, 'doctor', 'doctor-username', 'doctor-password');
});

document.getElementById('patient-form').addEventListener('submit', (event) => {
  submitLogin(event, 'patient', 'patient-username', 'patient-password');
});
