window.PMS = {
  token() {
    return localStorage.getItem('pms_token');
  },

  async api(path, options = {}) {
    const headers = { 'Content-Type': 'application/json' };
    const token = localStorage.getItem('pms_token');
    if (token) headers.Authorization = 'Bearer ' + token;
    const response = await fetch(path, {
      method: options.method || 'GET',
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined
    });
    const text = await response.text();
    let data = {};
    if (text) {
      try {
        data = JSON.parse(text);
      } catch (error) {
        data = { message: text };
      }
    }
    if (!response.ok) {
      const failure = new Error(data.message || 'Request failed');
      failure.status = response.status;
      throw failure;
    }
    return data;
  },

  homeFor(role) {
    if (role === 'admin') return '/Admin/dashboard.html';
    if (role === 'doctor') return '/Doctor/dashboard.html';
    return '/Patients/dashboard.html';
  },

  logout() {
    localStorage.removeItem('pms_token');
    localStorage.removeItem('pms_user');
    location.href = '/login.html';
  },

  async requireRole(role) {
    if (!localStorage.getItem('pms_token')) {
      location.href = '/login.html';
      return null;
    }
    try {
      const data = await this.api('/api/me');
      if (role && data.user.role !== role) {
        location.href = this.homeFor(data.user.role);
        return null;
      }
      return data.user;
    } catch (error) {
      this.logout();
      return null;
    }
  }
};
