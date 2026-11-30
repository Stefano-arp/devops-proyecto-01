const TOKEN_KEY = 'devops_auth_token';

const state = {
  token: localStorage.getItem(TOKEN_KEY) || '',
  currentUser: null,
  users: []
};

const els = {
  toast: document.getElementById('toast'),
  authView: document.getElementById('auth-view'),
  dashboardView: document.getElementById('dashboard-view'),
  tabLogin: document.getElementById('tab-login'),
  tabRegister: document.getElementById('tab-register'),
  loginForm: document.getElementById('login-form'),
  registerForm: document.getElementById('register-form'),
  authError: document.getElementById('auth-error'),
  loginIdentifier: document.getElementById('login-identifier'),
  loginPassword: document.getElementById('login-password'),
  registerUsername: document.getElementById('register-username'),
  registerEmail: document.getElementById('register-email'),
  registerPassword: document.getElementById('register-password'),
  registerRole: document.getElementById('register-role'),
  currentUserName: document.getElementById('current-user-name'),
  currentUserRole: document.getElementById('current-user-role'),
  healthBadge: document.getElementById('health-badge'),
  logoutBtn: document.getElementById('logout-btn'),
  usersSearch: document.getElementById('users-search'),
  usersCount: document.getElementById('users-count'),
  usersTbody: document.getElementById('users-tbody'),
  emptyState: document.getElementById('empty-state'),
  openCreateUserBtn: document.getElementById('open-create-user-btn'),
  userModal: document.getElementById('user-modal'),
  modalTitle: document.getElementById('modal-title'),
  modalError: document.getElementById('modal-error'),
  closeModalBtn: document.getElementById('close-modal-btn'),
  userCancel: document.getElementById('user-cancel'),
  userForm: document.getElementById('user-form'),
  userId: document.getElementById('user-id'),
  userUsername: document.getElementById('user-username'),
  userEmail: document.getElementById('user-email'),
  userPassword: document.getElementById('user-password'),
  passwordLabel: document.getElementById('password-label'),
  userRole: document.getElementById('user-role')
};

let toastTimer = null;

function showToast(message) {
  els.toast.textContent = message;
  els.toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.add('hidden'), 3200);
}

function showError(target, message) {
  if (!message) {
    target.textContent = '';
    target.classList.add('hidden');
    return;
  }
  target.textContent = message;
  target.classList.remove('hidden');
}

async function apiRequest(url, options = {}) {
  const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  if (state.token) {
    headers.Authorization = `Bearer ${state.token}`;
  }
  const response = await fetch(url, { ...options, headers });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = payload?.data?.[0]?.error || payload?.error || `Error HTTP ${response.status}`;
    const err = new Error(message);
    err.status = response.status;
    throw err;
  }
  return payload;
}

function switchAuthTab(mode) {
  showError(els.authError, '');
  const isLogin = mode === 'login';
  els.tabLogin.classList.toggle('active', isLogin);
  els.tabRegister.classList.toggle('active', !isLogin);
  els.loginForm.classList.toggle('hidden', !isLogin);
  els.registerForm.classList.toggle('hidden', isLogin);
}

function setSession(token, user) {
  state.token = token;
  state.currentUser = user;
  localStorage.setItem(TOKEN_KEY, token);
  els.currentUserName.textContent = `${user.username} (${user.email || 'sin correo'})`;
  els.currentUserRole.textContent = user.role || 'user';
  els.authView.classList.add('hidden');
  els.dashboardView.classList.remove('hidden');
}

function clearSession() {
  state.token = '';
  state.currentUser = null;
  state.users = [];
  localStorage.removeItem(TOKEN_KEY);
  els.dashboardView.classList.add('hidden');
  els.authView.classList.remove('hidden');
  els.loginForm.reset();
  els.registerForm.reset();
  switchAuthTab('login');
}

async function loadHealth() {
  try {
    const payload = await apiRequest('/api/health');
    const info = payload.data?.[0];
    if (info) {
      els.healthBadge.textContent = `API v${String(info.version).slice(0, 7)}`;
    }
  } catch (_) {
    els.healthBadge.textContent = 'API Sin conexión';
  }
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text ?? '';
  return div.innerHTML;
}

function renderUsers() {
  const query = els.usersSearch.value.trim().toLowerCase();
  const filtered = state.users.filter((user) => {
    if (!query) return true;
    return [user.username, user.email, user.role, String(user.id)]
      .filter(Boolean)
      .some((val) => String(val).toLowerCase().includes(query));
  });

  els.usersCount.textContent = `${filtered.length} ${filtered.length === 1 ? 'usuario' : 'usuarios'}`;
  els.usersTbody.innerHTML = '';
  els.emptyState.classList.toggle('hidden', filtered.length > 0);

  for (const user of filtered) {
    const tr = document.createElement('tr');
    tr.dataset.testid = `user-row-${user.id}`;
    const roleClass = user.role === 'admin' ? 'badge badge-admin' : 'badge badge-role';
    tr.innerHTML = `
      <td>${user.id}</td>
      <td>${escapeHtml(user.username)}</td>
      <td>${escapeHtml(user.email || '-')}</td>
      <td><span class="${roleClass}">${escapeHtml(user.role || 'user')}</span></td>
      <td>${escapeHtml(user.created_at || '-')}</td>
      <td class="col-actions">
        <div class="row-actions">
          <button type="button" class="btn btn-edit" data-action="edit" data-id="${user.id}" data-testid="edit-user-${user.id}">Editar</button>
          <button type="button" class="btn btn-danger" data-action="delete" data-id="${user.id}" data-testid="delete-user-${user.id}">Eliminar</button>
        </div>
      </td>
    `;
    els.usersTbody.appendChild(tr);
  }
}

async function loadUsers() {
  const payload = await apiRequest('/api/users');
  state.users = payload.data || [];
  renderUsers();
}

function openModal(user = null) {
  showError(els.modalError, '');
  els.userForm.reset();
  if (user) {
    els.modalTitle.textContent = `Editar Usuario #${user.id}`;
    els.userId.value = String(user.id);
    els.userUsername.value = user.username || '';
    els.userEmail.value = user.email || '';
    els.userRole.value = user.role || 'user';
    els.userPassword.required = false;
    els.passwordLabel.textContent = 'Nueva contraseña (opcional)';
  } else {
    els.modalTitle.textContent = 'Nuevo Usuario';
    els.userId.value = '';
    els.userRole.value = 'user';
    els.userPassword.required = true;
    els.passwordLabel.textContent = 'Contraseña';
  }
  els.userModal.classList.remove('hidden');
}

function closeModal() {
  els.userModal.classList.add('hidden');
}

els.tabLogin.addEventListener('click', () => switchAuthTab('login'));
els.tabRegister.addEventListener('click', () => switchAuthTab('register'));

els.loginForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  showError(els.authError, '');
  try {
    const payload = await apiRequest('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        identifier: els.loginIdentifier.value.trim(),
        password: els.loginPassword.value
      })
    });
    const session = payload.data[0];
    setSession(session.token, session.user);
    await Promise.all([loadHealth(), loadUsers()]);
    showToast(`Bienvenido, ${session.user.username}`);
  } catch (error) {
    showError(els.authError, error.message);
  }
});

els.registerForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  showError(els.authError, '');
  try {
    const payload = await apiRequest('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        username: els.registerUsername.value.trim(),
        email: els.registerEmail.value.trim(),
        password: els.registerPassword.value,
        role: els.registerRole.value
      })
    });
    const session = payload.data[0];
    setSession(session.token, session.user);
    await Promise.all([loadHealth(), loadUsers()]);
    showToast('Cuenta creada correctamente');
  } catch (error) {
    showError(els.authError, error.message);
  }
});

els.logoutBtn.addEventListener('click', async () => {
  try {
    await apiRequest('/api/auth/logout', { method: 'POST' });
  } catch (_) {}
  clearSession();
  showToast('Sesión cerrada');
});

els.usersSearch.addEventListener('input', renderUsers);
els.openCreateUserBtn.addEventListener('click', () => openModal(null));
els.closeModalBtn.addEventListener('click', closeModal);
els.userCancel.addEventListener('click', closeModal);

els.usersTbody.addEventListener('click', async (event) => {
  const btn = event.target.closest('button[data-action]');
  if (!btn) return;
  const id = Number(btn.dataset.id);
  const user = state.users.find((item) => item.id === id);
  if (!user) return;

  if (btn.dataset.action === 'edit') {
    openModal(user);
  } else if (btn.dataset.action === 'delete') {
    try {
      await apiRequest(`/api/users/${id}`, { method: 'DELETE' });
      await loadUsers();
      showToast(`Usuario ${user.username} eliminado`);
    } catch (error) {
      showToast(error.message);
    }
  }
});

els.userForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  showError(els.modalError, '');
  const id = els.userId.value;
  const body = {
    username: els.userUsername.value.trim(),
    email: els.userEmail.value.trim(),
    role: els.userRole.value
  };
  if (els.userPassword.value) {
    body.password = els.userPassword.value;
  }

  try {
    if (id) {
      await apiRequest(`/api/users/${id}`, {
        method: 'PUT',
        body: JSON.stringify(body)
      });
      showToast('Usuario actualizado');
    } else {
      await apiRequest('/api/users', {
        method: 'POST',
        body: JSON.stringify(body)
      });
      showToast('Usuario creado');
    }
    closeModal();
    await loadUsers();
  } catch (error) {
    showError(els.modalError, error.message);
  }
});

async function bootstrap() {
  if (!state.token) return;
  try {
    const payload = await apiRequest('/api/auth/me');
    setSession(state.token, payload.data[0]);
    await Promise.all([loadHealth(), loadUsers()]);
  } catch (_) {
    clearSession();
  }
}

bootstrap();
