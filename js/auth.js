// PlantCare - Authentication Module (Register, Login, Logout, Auth Modal)

window.PlantCareAuth = (() => {
  const { apiRequest, setAuthTokens, clearAuthTokens, isAuthenticated, getStoredUsername } =
    window.PlantCareAPI;

  async function register(username, email, password) {
    return apiRequest('/api/accounts/register/', {
      method: 'POST',
      auth: false,
      body: { username, email, password },
    });
  }

  async function login(username, password) {
    const tokens = await apiRequest('/api/accounts/login/', {
      method: 'POST',
      auth: false,
      body: { username, password },
    });
    setAuthTokens({
      access: tokens.access,
      refresh: tokens.refresh,
      username: tokens.username || username,
    });
    return tokens;
  }

  function logout() {
    clearAuthTokens();
    window.dispatchEvent(new CustomEvent('plantcare:auth-changed', { detail: { authenticated: false } }));
  }

  function openAuthModal(defaultTab = 'login') {
    const modal = document.getElementById('authModal');
    if (!modal) return;
    switchAuthTab(defaultTab);
    const errorBox = document.getElementById('authErrorMsg');
    if (errorBox) errorBox.textContent = '';
    modal.classList.add('active');
  }

  function closeAuthModal() {
    const modal = document.getElementById('authModal');
    if (modal) modal.classList.remove('active');
  }

  function switchAuthTab(tab) {
    const loginForm = document.getElementById('loginForm');
    const registerForm = document.getElementById('registerForm');
    const loginTabBtn = document.getElementById('authTabLogin');
    const regTabBtn = document.getElementById('authTabRegister');
    const errorBox = document.getElementById('authErrorMsg');
    const successBox = document.getElementById('authSuccessMsg');

    if (errorBox) errorBox.textContent = '';
    if (successBox) successBox.textContent = '';

    const isLogin = tab === 'login';
    if (loginForm) loginForm.style.display = isLogin ? 'block' : 'none';
    if (registerForm) registerForm.style.display = isLogin ? 'none' : 'block';
    if (loginTabBtn) loginTabBtn.classList.toggle('active', isLogin);
    if (regTabBtn) regTabBtn.classList.toggle('active', !isLogin);
  }

  function switchGateTab(tab) {
    const loginForm = document.getElementById('gateLoginForm');
    const registerForm = document.getElementById('gateRegisterForm');
    const loginTabBtn = document.getElementById('gateTabLogin');
    const regTabBtn = document.getElementById('gateTabRegister');
    const errorBox = document.getElementById('gateErrorMsg');
    const successBox = document.getElementById('gateSuccessMsg');

    if (errorBox) errorBox.textContent = '';
    if (successBox) successBox.textContent = '';

    const isLogin = tab === 'login';
    if (loginForm) loginForm.style.display = isLogin ? 'block' : 'none';
    if (registerForm) registerForm.style.display = isLogin ? 'none' : 'block';
    if (loginTabBtn) loginTabBtn.classList.toggle('active', isLogin);
    if (regTabBtn) regTabBtn.classList.toggle('active', !isLogin);
  }

  function updateNavbarAuthUI() {
    const guestGroup = document.getElementById('navGuestActions');
    const userGroup = document.getElementById('navUserActions');
    const usernameBadge = document.getElementById('navUsernameLabel');

    const loggedIn = isAuthenticated();
    document.body.classList.toggle('pc-guest', !loggedIn);
    document.body.classList.toggle('pc-authenticated', loggedIn);
    if (guestGroup) guestGroup.style.display = loggedIn ? 'none' : 'inline-flex';
    if (userGroup) userGroup.style.display = loggedIn ? 'inline-flex' : 'none';
    if (usernameBadge) {
      usernameBadge.textContent = loggedIn ? (getStoredUsername() || 'Account') : '';
    }
  }

  function initAuthEvents(onToast) {
    const openLoginBtn = document.getElementById('openLoginModalBtn');
    const openRegBtn = document.getElementById('openRegisterModalBtn');
    const closeBtn = document.getElementById('authModalCloseBtn');
    const modal = document.getElementById('authModal');
    const loginTabBtn = document.getElementById('authTabLogin');
    const regTabBtn = document.getElementById('authTabRegister');
    const loginForm = document.getElementById('loginForm');
    const registerForm = document.getElementById('registerForm');
    const logoutBtn = document.getElementById('logoutBtn');
    const errorBox = document.getElementById('authErrorMsg');
    const successBox = document.getElementById('authSuccessMsg');

    if (openLoginBtn) openLoginBtn.addEventListener('click', () => openAuthModal('login'));
    if (openRegBtn) openRegBtn.addEventListener('click', () => openAuthModal('register'));
    if (closeBtn) closeBtn.addEventListener('click', closeAuthModal);
    if (modal) {
      modal.addEventListener('click', (e) => {
        if (e.target === modal) closeAuthModal();
      });
    }
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && modal && modal.classList.contains('active')) {
        closeAuthModal();
      }
    });
    if (loginTabBtn) loginTabBtn.addEventListener('click', () => switchAuthTab('login'));
    if (regTabBtn) regTabBtn.addEventListener('click', () => switchAuthTab('register'));

    if (loginForm) {
      loginForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (errorBox) errorBox.textContent = '';
        if (successBox) successBox.textContent = '';

        const submitBtn = loginForm.querySelector('button[type="submit"]');
        const username = document.getElementById('loginUsername').value.trim();
        const password = document.getElementById('loginPassword').value;

        if (!username || !password) {
          if (errorBox) errorBox.textContent = 'Username and password are required.';
          return;
        }

        submitBtn.disabled = true;
        try {
          const tokens = await login(username, password);
          closeAuthModal();
          loginForm.reset();
          updateNavbarAuthUI();
          window.dispatchEvent(new CustomEvent('plantcare:auth-changed', { detail: { authenticated: true } }));
          const nextRoute = window.PlantCareRouter?.consumePendingRoute?.() || 'home';
          window.PlantCareRouter?.navigateTo(nextRoute);
          if (onToast) onToast(`Welcome back, ${tokens.username || username}!`, '🌿');
        } catch (err) {
          if (errorBox) errorBox.textContent = err.message;
        } finally {
          submitBtn.disabled = false;
        }
      });
    }

    if (registerForm) {
      registerForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (errorBox) errorBox.textContent = '';
        if (successBox) successBox.textContent = '';

        const submitBtn = registerForm.querySelector('button[type="submit"]');
        const username = document.getElementById('regUsername').value.trim();
        const email = document.getElementById('regEmail').value.trim();
        const password = document.getElementById('regPassword').value;

        if (!username || !password) {
          if (errorBox) errorBox.textContent = 'Username and password are required.';
          return;
        }

        submitBtn.disabled = true;
        try {
          await register(username, email, password);
          registerForm.reset();
          switchAuthTab('login');
          const loginUsernameInput = document.getElementById('loginUsername');
          if (loginUsernameInput) loginUsernameInput.value = username;
          if (successBox) {
            successBox.textContent = 'Registration successful! Sign in with your username and password below.';
          }
          if (onToast) onToast('Account created! You can now log in.', '🎉');
        } catch (err) {
          if (errorBox) errorBox.textContent = err.message;
        } finally {
          submitBtn.disabled = false;
        }
      });
    }

    if (logoutBtn) {
      logoutBtn.addEventListener('click', () => {
        logout();
        updateNavbarAuthUI();
        window.PlantCareRouter?.navigateTo('auth');
        if (onToast) onToast('Logged out successfully.', '👋');
      });
    }

    // Dedicated Logged-Out Auth Gate (#view-auth) handlers
    const gateLoginTabBtn = document.getElementById('gateTabLogin');
    const gateRegTabBtn = document.getElementById('gateTabRegister');
    const gateLoginForm = document.getElementById('gateLoginForm');
    const gateRegisterForm = document.getElementById('gateRegisterForm');
    const gateErrorBox = document.getElementById('gateErrorMsg');
    const gateSuccessBox = document.getElementById('gateSuccessMsg');

    if (gateLoginTabBtn) gateLoginTabBtn.addEventListener('click', () => switchGateTab('login'));
    if (gateRegTabBtn) gateRegTabBtn.addEventListener('click', () => switchGateTab('register'));

    if (gateLoginForm) {
      gateLoginForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (gateErrorBox) gateErrorBox.textContent = '';
        if (gateSuccessBox) gateSuccessBox.textContent = '';

        const submitBtn = gateLoginForm.querySelector('button[type="submit"]');
        const username = document.getElementById('gateLoginUsername').value.trim();
        const password = document.getElementById('gateLoginPassword').value;

        if (!username || !password) {
          if (gateErrorBox) gateErrorBox.textContent = 'Username and password are required.';
          return;
        }

        submitBtn.disabled = true;
        try {
          const tokens = await login(username, password);
          gateLoginForm.reset();
          updateNavbarAuthUI();
          window.dispatchEvent(new CustomEvent('plantcare:auth-changed', { detail: { authenticated: true } }));
          const nextRoute = window.PlantCareRouter?.consumePendingRoute?.() || 'home';
          window.PlantCareRouter?.navigateTo(nextRoute);
          if (onToast) onToast(`Welcome back, ${tokens.username || username}!`, '🌿');
        } catch (err) {
          if (gateErrorBox) gateErrorBox.textContent = err.message;
        } finally {
          submitBtn.disabled = false;
        }
      });
    }

    if (gateRegisterForm) {
      gateRegisterForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (gateErrorBox) gateErrorBox.textContent = '';
        if (gateSuccessBox) gateSuccessBox.textContent = '';

        const submitBtn = gateRegisterForm.querySelector('button[type="submit"]');
        const username = document.getElementById('gateRegUsername').value.trim();
        const email = document.getElementById('gateRegEmail').value.trim();
        const password = document.getElementById('gateRegPassword').value;

        if (!username || !password) {
          if (gateErrorBox) gateErrorBox.textContent = 'Username and password are required.';
          return;
        }

        submitBtn.disabled = true;
        try {
          await register(username, email, password);
          gateRegisterForm.reset();
          switchGateTab('login');
          const loginUsernameInput = document.getElementById('gateLoginUsername');
          if (loginUsernameInput) loginUsernameInput.value = username;
          if (gateSuccessBox) {
            gateSuccessBox.textContent = 'Registration successful! Sign in with your username and password below.';
          }
          if (onToast) onToast('Account created! You can now log in.', '🎉');
        } catch (err) {
          if (gateErrorBox) gateErrorBox.textContent = err.message;
        } finally {
          submitBtn.disabled = false;
        }
      });
    }

    window.addEventListener('plantcare:auth-expired', () => {
      updateNavbarAuthUI();
      window.dispatchEvent(new CustomEvent('plantcare:auth-changed', { detail: { authenticated: false } }));
      window.PlantCareRouter?.navigateTo('auth');
      switchGateTab('login');
      if (onToast) onToast('Session expired. Please log in again.', '🔒');
    });

    updateNavbarAuthUI();
  }

  function initAuth(options = {}) {
    const onToast = typeof options === 'function' ? options : options.onToast;
    const onAuthChange = typeof options === 'object' ? options.onAuthChange : null;

    initAuthEvents(onToast);

    if (typeof onAuthChange === 'function') {
      window.addEventListener('plantcare:auth-changed', () => {
        onAuthChange();
      });
    }
  }

  return {
    register,
    login,
    logout,
    openAuthModal,
    closeAuthModal,
    switchGateTab,
    updateNavbarAuthUI,
    initAuthEvents,
    initAuth,
  };
})();
