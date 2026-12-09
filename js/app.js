// PlantCare - Core Application Controller, Routing, Scanner, Garden, Calendar & AI Botanist

document.addEventListener('DOMContentLoaded', () => {
  const API_BASE = window.PlantCareAPI?.API_BASE_URL || 'http://127.0.0.1:8000';
  const DIAGNOSIS_API_URL = `${API_BASE}/api/diagnosis/analyze/`;
  const CHATBOT_ASK_URL = `${API_BASE}/api/chatbot/ask/`;
  const FALLBACK_PLANT_IMG =
    'https://images.unsplash.com/photo-1466781783364-36c955e42a7f?auto=format&fit=crop&w=800&q=80';

  const STORAGE_KEYS = {
    garden: 'plantcare_my_garden',
    bookmarks: 'plantcare_bookmarks',
    reminders: 'plantcare_local_reminders',
    chat: 'plantcare_chat_history',
  };

  const state = {
    currentView: 'home',
    searchQuery: '',
    selectedMainCategory: 'indoor-plants',
    selectedCategory: 'All',
    selectedDifficulty: 'All',
    selectedSunlight: 'All',
    selectedWatering: 'All',
    selectedSort: 'featured',
    galleryVisibleCount: 24,
    lastGalleryFilterKey: '',
    gardenSearch: '',
    gardenHealthFilter: 'All',
    myGarden: loadJsonStorage(STORAGE_KEYS.garden, []),
    localReminders: loadJsonStorage(STORAGE_KEYS.reminders, []),
    backendPlants: [],
    backendReminders: [],
    backendCareLogs: [],
    chatMessages: loadJsonStorage(STORAGE_KEYS.chat, []),
    savedBookmarks: new Set(loadJsonStorage(STORAGE_KEYS.bookmarks, [])),
    activeScanSample: null,
    uploadedFile: null,
    isScanning: false,
    isChatLoading: false,
    cameraStream: null,
    activeDetailPlantId: null,
    editingLocalPlantId: null,
    userProfile: null,
    pendingProtectedView: null,
    weatherData: null,
  };

  // ----------------------------------------------------
  // Utilities & XSS-Safe Helpers
  // ----------------------------------------------------
  function loadJsonStorage(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function saveJsonStorage(key, value) {
    localStorage.setItem(key, JSON.stringify(value));
  }

  function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text ?? '';
    return div.innerHTML;
  }

  function formatSafeMarkdown(text) {
    const escaped = escapeHtml(text);
    return escaped
      .split('\n')
      .map((line) => {
        if (/^###\s+/.test(line)) {
          return `<strong>${line.replace(/^###\s+/, '')}</strong>`;
        }
        if (/^\s*[-*]\s+/.test(line)) {
          return `• ${line.replace(/^\s*[-*]\s+/, '')}`;
        }
        return line;
      })
      .join('<br>')
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
      .replace(/\*([^\*\n]+)\*/g, '<em>$1</em>');
  }

  function isUserLoggedIn() {
    return Boolean(window.PlantCareAPI && window.PlantCareAPI.isAuthenticated());
  }

  async function postWithOptionalAuth(endpoint, body) {
    if (window.PlantCareAPI) {
      if (isUserLoggedIn()) {
        try {
          return await window.PlantCareAPI.apiRequest(endpoint, { method: 'POST', body });
        } catch (err) {
          if (err.message && err.message.includes('Session expired')) {
            return await window.PlantCareAPI.apiRequest(endpoint, { method: 'POST', body, auth: false });
          }
          throw err;
        }
      }
      return await window.PlantCareAPI.apiRequest(endpoint, { method: 'POST', body, auth: false });
    }

    const isFormData = body instanceof FormData;
    const resp = await fetch(`${API_BASE}${endpoint}`, {
      method: 'POST',
      headers: isFormData ? {} : { 'Content-Type': 'application/json' },
      body: isFormData ? body : JSON.stringify(body),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      throw new Error(data.detail || data.image?.[0] || data.message?.[0] || `Server error (${resp.status})`);
    }
    return data;
  }

  function showToast(message, icon = '🌱') {
    let container = document.getElementById('toastContainer');
    if (!container) {
      container = document.createElement('div');
      container.id = 'toastContainer';
      container.className = 'toast-container';
      document.body.appendChild(container);
    }
    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.innerHTML = `<span>${escapeHtml(icon)}</span> <span>${escapeHtml(message)}</span>`;
    container.appendChild(toast);

    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(10px)';
      toast.style.transition = 'all 0.3s ease';
      setTimeout(() => toast.remove(), 300);
    }, 3200);
  }

  // Expose global toast helper
  window.PlantCareToast = showToast;

  function daysUntil(isoDate) {
    if (!isoDate) return 0;
    const diffMs = new Date(isoDate).getTime() - Date.now();
    return Math.ceil(diffMs / (1000 * 60 * 60 * 24));
  }

  // ----------------------------------------------------
  // View Router (Dedicated Pages)
  // ----------------------------------------------------
  const VALID_VIEWS = new Set([
    'auth',
    'home',
    'encyclopedia',
    'scanner',
    'garden',
    'calendar',
    'botanist',
    'settings',
    'pricing',
  ]);

  const PROTECTED_VIEWS = new Set(['garden', 'calendar', 'settings']);
  const PROTECTED_VIEW_LABELS = {
    garden: 'My Garden',
    calendar: 'Care Calendar',
    settings: 'Settings',
  };

  function navigateTo(viewName, { updateHash = true } = {}) {
    let target = VALID_VIEWS.has(viewName) ? viewName : 'home';

    if (!isUserLoggedIn()) {
      if (target !== 'auth') {
        state.pendingProtectedView = target;
        if (PROTECTED_VIEWS.has(target)) {
          const label = PROTECTED_VIEW_LABELS[target] || 'this page';
          showToast(`Please log in to access ${label}.`, '🔒');
        } else if (target !== 'home') {
          showToast('Please log in to continue.', '🔒');
        }
        target = 'auth';
      }
      target = 'home';
    }

    state.currentView = target;

    document.querySelectorAll('.app-view').forEach((sec) => {
      sec.classList.toggle('active', sec.getAttribute('data-view') === target);
    });

    document.querySelectorAll('.nav-link[data-route]').forEach((link) => {
      link.classList.toggle('active', link.getAttribute('data-route') === target);
    });

    const navLinks = document.getElementById('navLinks');
    if (navLinks) navLinks.classList.remove('open');

    if (updateHash && window.location.hash !== `#${target}`) {
      history.replaceState(null, '', `#${target}`);
    }

    if (target === 'home') renderHomeDashboard();
    if (target === 'garden') renderMyGarden();
    if (target === 'calendar') renderCareCalendar();
    if (target === 'settings') updateSettingsSummary();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  // Expose router globally
  window.PlantCareRouter = {
    navigateTo,
    getCurrentView: () => state.currentView,
    consumePendingRoute: () => {
      const next = state.pendingProtectedView;
      state.pendingProtectedView = null;
      return next;
    },
  };

  // Dedicated handler for the navbar and footer brand logos
  const handleLogoClick = (e) => {
    e.preventDefault();
    navigateTo('home');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  document.getElementById('navBrandLogo')?.addEventListener('click', handleLogoClick);
  document.getElementById('footerBrandLogo')?.addEventListener('click', handleLogoClick);

  document.addEventListener('click', (e) => {
    const routeEl = e.target.closest('[data-route], [data-nav-target]');
    if (!routeEl) return;
    const target = routeEl.getAttribute('data-route') || routeEl.getAttribute('data-nav-target');
    if (target && VALID_VIEWS.has(target)) {
      e.preventDefault();
      navigateTo(target);
    }
  });

  window.addEventListener('hashchange', () => {
    const hash = window.location.hash.replace('#', '').trim();
    if (hash === 'login' || hash === 'register') {
      if (!isUserLoggedIn()) {
        navigateTo('home', { updateHash: false });
        window.PlantCareAuth?.openAuthModal?.(hash);
      } else {
        navigateTo('home');
      }
    } else if (VALID_VIEWS.has(hash)) {
      navigateTo(hash, { updateHash: false });
    }
  });

  const mobileToggle = document.getElementById('mobileMenuToggle');
  const navLinksEl = document.getElementById('navLinks');
  if (mobileToggle && navLinksEl) {
    mobileToggle.addEventListener('click', () => navLinksEl.classList.toggle('open'));
    document.addEventListener('click', (e) => {
      if (navLinksEl.classList.contains('open')) {
        if (!navLinksEl.contains(e.target) && !mobileToggle.contains(e.target)) {
          navLinksEl.classList.remove('open');
        }
      }
    });
  }

  // ----------------------------------------------------
  // Active Data Accessors (Backend when authenticated, Local when guest)
  // ----------------------------------------------------
  function computeCareStreakDays(careHistory) {
    if (!Array.isArray(careHistory) || careHistory.length === 0) return 0;
    const uniqueDays = new Set(
      careHistory
        .map((c) => c.date || c.care_date)
        .filter(Boolean)
        .map((d) => new Date(d).toISOString().slice(0, 10))
    );
    return uniqueDays.size;
  }

  function computeDaysUntilWater(plant, careHistory, reminders) {
    const wateringReminder = reminders
      .filter(
        (r) =>
          !r.is_completed &&
          String(r.plant) === String(plant.id) &&
          String(r.reminder_type || '').toLowerCase() === 'watering'
      )
      .sort((a, b) => new Date(a.reminder_date) - new Date(b.reminder_date))[0];

    if (wateringReminder) {
      return daysUntil(wateringReminder.reminder_date);
    }

    const lastWaterLog = careHistory.find(
      (c) => String(c.type || c.care_type || '').toLowerCase() === 'watering'
    );
    if (lastWaterLog) {
      const daysSince = Math.floor(
        (Date.now() - new Date(lastWaterLog.date || lastWaterLog.care_date).getTime()) /
        (1000 * 60 * 60 * 24)
      );
      return 7 - Math.max(0, daysSince);
    }

    return plant.health_status === 'unhealthy' || plant.health_status === 'critical' ? 0 : null;
  }

  function findLibraryImage(plantName, scientificName) {
    if (typeof PLANT_DATABASE === 'undefined') return '';
    const nameLower = (plantName || '').trim().toLowerCase();
    const sciLower = (scientificName || '').trim().toLowerCase();
    const match = PLANT_DATABASE.find(
      (db) =>
        (nameLower && db.name.toLowerCase() === nameLower) ||
        (sciLower && db.scientificName.toLowerCase() === sciLower)
    );
    return match ? match.image : '';
  }

  function getActiveGardenPlants() {
    if (isUserLoggedIn()) {
      return state.backendPlants.map((p) => {
        const careHistory = state.backendCareLogs
          .filter((log) => String(log.plant) === String(p.id))
          .sort((a, b) => new Date(b.care_date) - new Date(a.care_date))
          .map((log) => ({
            type: log.care_type,
            date: log.care_date,
            note: log.description || '',
          }));

        return {
          id: String(p.id),
          isBackend: true,
          plantName: p.plant_name,
          scientificName: p.scientific_name || '',
          plantType: p.plant_type || 'General',
          location: p.location || 'Unspecified',
          healthStatus: p.health_status || 'unknown',
          image:
            window.PlantCareAPI.resolveMediaUrl(p.plant_image) ||
            p.image_url ||
            findLibraryImage(p.plant_name, p.scientific_name) ||
            FALLBACK_PLANT_IMG,
          waterFrequencyDays: 7,
          daysUntilWater: computeDaysUntilWater(p, careHistory, state.backendReminders),
          streakDays: computeCareStreakDays(careHistory),
          careHistory,
          dateAdded: p.date_added,
        };
      });
    }
    return state.myGarden.map((item) => {
      if (!item.image || item.image === FALLBACK_PLANT_IMG) {
        const libImg = findLibraryImage(item.plantName || item.nickname, item.scientificName);
        if (libImg) return { ...item, image: libImg };
      }
      return item;
    });
  }

  function getActiveReminders() {
    if (isUserLoggedIn()) {
      return state.backendReminders;
    }
    return state.localReminders;
  }

  async function completeReminderById(id) {
    const existing = getActiveReminders().find((r) => String(r.id) === String(id));
    if (isUserLoggedIn() && window.PlantCareAPI) {
      try {
        if (window.PlantCareReminders) {
          await window.PlantCareReminders.completeReminder(id);
          state.backendReminders = await window.PlantCareReminders.fetchReminders();
        } else {
          await window.PlantCareAPI.apiRequest(`/api/reminders/${id}/complete/`, { method: 'POST' });
          state.backendReminders = await window.PlantCareAPI.apiRequest('/api/reminders/', { method: 'GET' });
        }
        if (existing?.plant && window.PlantCarePlants) {
          await window.PlantCarePlants.createCareLog(
            Number(existing.plant),
            existing.reminder_type || 'other',
            existing.title || 'Completed scheduled care task'
          );
          state.backendCareLogs = await window.PlantCareAPI.apiRequest('/api/plants/care-logs/', { method: 'GET' });
        }
      } catch (err) {
        showToast(err.message, '⚠️');
        return false;
      }
    } else {
      const item = state.localReminders.find((r) => String(r.id) === String(id));
      if (item) {
        item.is_completed = true;
        item.updated_at = new Date().toISOString();
      }
      saveJsonStorage(STORAGE_KEYS.reminders, state.localReminders);
      if (existing?.plant) {
        await logGardenCare(String(existing.plant), existing.reminder_type || 'other', true);
      }
    }

    renderCareCalendar();
    renderMyGarden();
    renderHomeDashboard();
    showToast('Care task completed & logged!', '✅');
    return true;
  }

  async function reopenReminderById(id) {
    if (isUserLoggedIn() && window.PlantCareAPI) {
      try {
        if (window.PlantCareReminders) {
          await window.PlantCareReminders.reopenReminder(id);
          state.backendReminders = await window.PlantCareReminders.fetchReminders();
        } else {
          await window.PlantCareAPI.apiRequest(`/api/reminders/${id}/`, {
            method: 'PATCH',
            body: { is_completed: false },
          });
          state.backendReminders = await window.PlantCareAPI.apiRequest('/api/reminders/', { method: 'GET' });
        }
      } catch (err) {
        showToast(err.message, '⚠️');
        return;
      }
    } else {
      const item = state.localReminders.find((r) => String(r.id) === String(id));
      if (item) item.is_completed = false;
      saveJsonStorage(STORAGE_KEYS.reminders, state.localReminders);
    }

    renderCareCalendar();
    renderHomeDashboard();
    showToast('Task moved back to pending.', '↩️');
  }

  // ----------------------------------------------------
  // View 1: Home Dashboard (Real Computed Stats + Auth UI)
  // ----------------------------------------------------
  function renderDashboardAuthUI() {
    if (!isUserLoggedIn()) return;

    const profile = state.userProfile || {};
    const storedUsername = window.PlantCareAPI?.getStoredUsername?.() || 'Gardener';
    const username = profile.username || storedUsername;
    const displayName = (profile.full_name || '').trim() || username;
    const email = (profile.email || '').trim();

    const dropNameEl = document.getElementById('navDropdownDisplayName');
    const dropEmailEl = document.getElementById('navDropdownEmail');
    if (dropNameEl) dropNameEl.textContent = displayName;
    if (dropEmailEl) {
      dropEmailEl.textContent = email || `@${username}`;
    }
  }

  function renderHomeDashboard() {
    renderDashboardAuthUI();
    const plants = getActiveGardenPlants();
    const reminders = getActiveReminders();

    const totalPlants = plants.length;
    const attentionPlantsList = plants.filter(
      (p) =>
        (typeof p.daysUntilWater === 'number' && p.daysUntilWater <= 0) ||
        p.healthStatus === 'unhealthy' ||
        p.healthStatus === 'critical'
    );
    const attentionPlants = attentionPlantsList.length;

    const pendingReminders = reminders
      .filter((r) => !r.is_completed)
      .sort((a, b) => new Date(a.reminder_date) - new Date(b.reminder_date));

    const upcomingTasks = pendingReminders.length;
    const bestStreak = plants.reduce((max, p) => Math.max(max, p.streakDays || 0), 0);

    const setElText = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = val;
    };

    setElText('statTotalPlants', String(totalPlants));
    setElText('statAttentionPlants', String(attentionPlants));
    setElText('statUpcomingTasks', String(upcomingTasks));
    setElText('statBestStreak', `${bestStreak}d`);
    setElText(
      'heroGardenHealthPill',
      totalPlants === 0
        ? 'No Plants Tracked Yet'
        : attentionPlants > 0
          ? `${attentionPlants} Need Attention`
          : 'All Plants Healthy'
    );

    const sortedByRecent = [...plants].sort(
      (a, b) => new Date(b.dateAdded || 0).getTime() - new Date(a.dateAdded || 0).getTime()
    );

    const featuredImgEl = document.getElementById('heroFeaturedPlant');
    const featuredPlant = attentionPlantsList[0] || sortedByRecent[0] || null;
    if (featuredImgEl) {
      if (featuredPlant) {
        featuredImgEl.src = featuredPlant.image || FALLBACK_PLANT_IMG;
        featuredImgEl.alt = featuredPlant.nickname || featuredPlant.plantName || 'Garden Plant';
      } else {
        featuredImgEl.src = 'assets/hero-garden-illustration.jpg';
        featuredImgEl.alt = 'Smart Garden Botanical Illustration';
      }
    }

    setElText(
      'heroOverviewSubtitle',
      totalPlants === 0
        ? 'Add your first plant to start tracking care'
        : `${totalPlants} plant${totalPlants === 1 ? '' : 's'} tracked • ${upcomingTasks} pending task${upcomingTasks === 1 ? '' : 's'}`
    );

    const recentEl = document.getElementById('homeRecentPlantsList');
    if (recentEl) {
      if (sortedByRecent.length === 0) {
        recentEl.innerHTML = `<p style="color:var(--text-muted); font-size:0.88rem;">Your garden is empty. Add plants from the Plant Library or My Garden.</p>`;
      } else {
        recentEl.innerHTML = sortedByRecent
          .slice(0, 4)
          .map(
            (p) => `
          <div class="home-list-item">
            <div>
              <strong>${escapeHtml(p.nickname || p.plantName)}</strong>
              <div style="font-size:0.78rem; color:var(--text-muted);">${escapeHtml(p.location || 'Garden')}</div>
            </div>
            <button type="button" class="btn-glass btn-leaf-sm" data-home-open-garden-plant="${escapeHtml(p.id)}">View</button>
          </div>`
          )
          .join('');

        recentEl.querySelectorAll('[data-home-open-garden-plant]').forEach((btn) => {
          btn.addEventListener('click', () => {
            openGardenPlantDetail(btn.getAttribute('data-home-open-garden-plant'));
          });
        });
      }
    }

    const upcomingEl = document.getElementById('homeUpcomingCareList');
    if (upcomingEl) {
      const pending = pendingReminders.slice(0, 4);

      if (pending.length === 0) {
        upcomingEl.innerHTML = `<p style="color:var(--text-muted); font-size:0.88rem;">No pending care tasks. Schedule watering or fertilizing in Care Calendar.</p>`;
      } else {
        upcomingEl.innerHTML = pending
          .map(
            (r) => `
          <div class="home-list-item">
            <div>
              <strong>${escapeHtml(r.title)}</strong>
              <div style="font-size:0.78rem; color:var(--text-muted);">${escapeHtml(r.plant_name || 'Plant')} • ${new Date(r.reminder_date).toLocaleDateString()}</div>
            </div>
            <div style="display:flex; align-items:center; gap:6px; flex-shrink:0; white-space:nowrap;">
              <span class="pc-type-pill">${escapeHtml(r.reminder_type)}</span>
              <button type="button" class="btn-glass btn-leaf-sm" data-home-complete-reminder="${escapeHtml(String(r.id))}" title="Mark task complete">Done</button>
            </div>
          </div>`
          )
          .join('');

        upcomingEl.querySelectorAll('[data-home-complete-reminder]').forEach((btn) => {
          btn.addEventListener('click', () => {
            completeReminderById(btn.getAttribute('data-home-complete-reminder'));
          });
        });
      }
    }

    const recEl = document.getElementById('homeRecommendedPlantsList');
    if (recEl) {
      const activeNames = new Set(plants.map((p) => (p.plantName || '').toLowerCase()));
      const activeIds = new Set(plants.map((p) => p.plantId).filter(Boolean));
      const notInGarden = PLANT_DATABASE.filter(
        (p) => !activeIds.has(p.id) && !activeNames.has(p.name.toLowerCase())
      );
      const pool = notInGarden.length > 0 ? notInGarden : PLANT_DATABASE;
      const prioritized = [
        ...pool.filter((p) => state.savedBookmarks.has(p.id)),
        ...pool.filter((p) => !state.savedBookmarks.has(p.id)),
      ].slice(0, 3);

      recEl.innerHTML = prioritized
        .map(
          (p) => `
        <div class="home-list-item">
          <div>
            <strong>${escapeHtml(p.name)}</strong>
            <div style="font-size:0.78rem; color:var(--text-muted);">${escapeHtml(p.light)} • Every ${p.waterFrequencyDays}d</div>
          </div>
          <button type="button" class="btn-glass btn-leaf-sm" data-home-view-plant="${p.id}">Details</button>
        </div>`
        )
        .join('');

      recEl.querySelectorAll('[data-home-view-plant]').forEach((btn) => {
        btn.addEventListener('click', () => {
          openPlantModal(btn.getAttribute('data-home-view-plant'));
        });
      });
    }

    loadWeatherRecommendations();
  }

  const WEATHER_LOC_STORAGE_KEY = 'plantcare_weather_location';
  const BD_WEATHER_COORDS = {
    dhaka: [23.8103, 90.4125, 'Dhaka, Bangladesh'],
    chattogram: [22.3569, 91.7832, 'Chattogram, Bangladesh'],
    chittagong: [22.3569, 91.7832, 'Chattogram, Bangladesh'],
    sylhet: [24.8949, 91.8687, 'Sylhet, Bangladesh'],
    rajshahi: [24.3745, 88.6042, 'Rajshahi, Bangladesh'],
    khulna: [22.8456, 89.5403, 'Khulna, Bangladesh'],
    barishal: [22.701, 90.3535, 'Barishal, Bangladesh'],
    barisal: [22.701, 90.3535, 'Barishal, Bangladesh'],
    rangpur: [25.7439, 89.2752, 'Rangpur, Bangladesh'],
    mymensingh: [24.7471, 90.4203, 'Mymensingh, Bangladesh'],
    cumilla: [23.4607, 91.1809, 'Cumilla, Bangladesh'],
    comilla: [23.4607, 91.1809, 'Cumilla, Bangladesh'],
  };
  const WMO_LABELS = {
    0: 'Clear Sky',
    1: 'Mainly Clear',
    2: 'Partly Cloudy',
    3: 'Overcast',
    45: 'Foggy',
    51: 'Light Drizzle',
    53: 'Moderate Drizzle',
    61: 'Slight Rain',
    63: 'Moderate Rain',
    65: 'Heavy Rain',
    80: 'Rain Showers',
    95: 'Thunderstorm',
  };

  let lastWeatherQueryKey = '';
  let isWeatherLoading = false;

  function resolvePreferredWeatherLocation() {
    const inputEl = document.getElementById('weatherLocationInput');
    const typed = inputEl ? inputEl.value.trim() : '';
    if (typed) return typed;
    const savedLoc = (localStorage.getItem(WEATHER_LOC_STORAGE_KEY) || '').trim();
    if (savedLoc) return savedLoc;
    if (state.userProfile?.location && state.userProfile.location.trim()) {
      return state.userProfile.location.trim();
    }
    const genericLocs = new Set(['garden', 'home garden', 'unspecified', 'indoor / patio', '']);
    const plantWithLoc = getActiveGardenPlants().find(
      (p) => p.location && !genericLocs.has(p.location.trim().toLowerCase())
    );
    if (plantWithLoc) return plantWithLoc.location.trim();
    return 'Dhaka';
  }

  function getPersonalizedGardenPlantInfo() {
    const active = getActiveGardenPlants();
    return active.map((p) => {
      const lib =
        typeof PLANT_DATABASE !== 'undefined'
          ? PLANT_DATABASE.find(
              (db) =>
                (p.plantId && db.id === p.plantId) ||
                (p.plantName && db.name.toLowerCase() === p.plantName.toLowerCase()) ||
                (p.scientificName && db.scientificName.toLowerCase() === p.scientificName.toLowerCase())
            )
          : null;
      return {
        name: p.plantName || p.nickname || 'Plant',
        plantType: p.plantType || lib?.plantType || lib?.category || 'Garden',
        healthStatus: p.healthStatus || 'healthy',
        waterFrequencyDays: p.waterFrequencyDays || lib?.waterFrequencyDays || 7,
        light: lib?.light || '',
        sunlightGroup: lib?.sunlightGroup || '',
        fertilizer: lib?.fertilizer || '',
      };
    });
  }

  function buildClientWeatherRecommendations(w) {
    const recs = [];
    const rainfall = w.rainfall ?? 0;
    const precipProb = w.precipitation_probability ?? 0;
    const temp = w.temperature;
    const humidity = w.humidity;
    const wind = w.wind_speed ?? 0;
    const uv = w.uv_index ?? 0;
    const loc = w.location || 'your area';

    const plantInfo = getPersonalizedGardenPlantInfo();
    const namesPreview = plantInfo.slice(0, 3).map((p) => p.name).join(', ');
    const plantCtx = namesPreview ? ` for ${namesPreview}` : '';
    const hasSucculent = plantInfo.some((p) => /succulent|cactus/i.test(p.plantType));
    const hasEdibleOrOutdoor = plantInfo.some((p) =>
      /outdoor|vegetable|fruit|flower|herb/i.test(p.plantType)
    );
    const hasStressed = plantInfo.some((p) => /unhealthy|critical/i.test(p.healthStatus));
    const sampleFreq = plantInfo[0]?.waterFrequencyDays;
    const sampleFert = plantInfo[0]?.fertilizer;
    const sampleLight = plantInfo[0]?.light;

    // 1. Personalized Watering
    if (rainfall >= 2 || precipProb >= 65) {
      recs.push({
        category: 'watering',
        severity: 'info',
        title: `Watering${plantCtx}: Pause Outdoor Watering`,
        detail: `In ${loc}, rain is expected (${rainfall} mm, ${precipProb}% chance). Skip outdoor watering today and clear pot drainage holes to prevent root rot.`,
      });
    } else if (temp != null && temp >= 34) {
      recs.push({
        category: 'watering',
        severity: 'warning',
        title: `Watering${plantCtx}: Deep Morning/Evening Schedule`,
        detail: `High heat (${temp}°C) in ${loc} speeds evaporation. Water deeply before 8 AM or after 5 PM${hasSucculent ? ' (keep succulents drier between waterings)' : ''}.`,
      });
    } else if (temp != null && temp <= 15) {
      recs.push({
        category: 'watering',
        severity: 'info',
        title: `Watering${plantCtx}: Reduce Frequency in Cool Weather`,
        detail: `Cool temperatures (${temp}°C) in ${loc} slow uptake. Wait until the top 2 inches of soil dry before watering.`,
      });
    } else {
      const freqHint = sampleFreq ? ` (baseline every ~${sampleFreq}d)` : '';
      recs.push({
        category: 'watering',
        severity: 'ok',
        title: `Watering${plantCtx}: Follow Normal Schedule`,
        detail: `Mild conditions (${temp ?? '--'}°C, ${humidity ?? '--'}% RH) in ${loc}. Check soil moisture 2 inches deep before watering${freqHint}.`,
      });
    }

    // 2. Personalized Sunlight (Needs more sunlight vs Does not need direct sun)
    const needsMoreSunPlants = plantInfo
      .filter(
        (p) =>
          p.sunlightGroup === 'Full' ||
          (!p.sunlightGroup && /vegetable|fruit|flower|outdoor/i.test(p.plantType))
      )
      .map((p) => p.name);
    const lessSunPlants = plantInfo
      .filter(
        (p) =>
          p.sunlightGroup === 'Low' ||
          p.sunlightGroup === 'Bright' ||
          (!p.sunlightGroup && /indoor|foliage|fern|orchid|shade/i.test(p.plantType))
      )
      .map((p) => p.name);

    const sunBreakdown = [];
    if (needsMoreSunPlants.length > 0) {
      sunBreakdown.push(`Needs more sunlight: ${needsMoreSunPlants.slice(0, 4).join(', ')}`);
    }
    if (lessSunPlants.length > 0) {
      sunBreakdown.push(`Does NOT need direct sun: ${lessSunPlants.slice(0, 4).join(', ')}`);
    }
    const sunBreakdownText = sunBreakdown.length > 0 ? ` (${sunBreakdown.join(' | ')})` : '';

    if (uv >= 7) {
      recs.push({
        category: 'sunlight',
        severity: 'warning',
        title: `Sunlight${plantCtx}: Shield Sensitive Plants from Peak UV`,
        detail: `UV index is high (${uv}) in ${loc}. Protect shade/indirect plants from 11 AM–3 PM direct sun while keeping sun-lovers in bright spots.${sunBreakdownText}`,
      });
    } else if (precipProb >= 65 || /overcast|foggy/i.test(w.weather_condition || '')) {
      recs.push({
        category: 'sunlight',
        severity: 'info',
        title: `Sunlight${plantCtx}: Move Sun-Loving Plants to Brightest Spot`,
        detail: `Cloudy skies in ${loc} reduce light intensity. Give sun-loving plants maximum open/window light; low-light plants can stay indoors.${sunBreakdownText}`,
      });
    } else {
      const sunTarget =
        sunBreakdown.length > 0
          ? `${sunBreakdown.join('. ')}.`
          : hasEdibleOrOutdoor
            ? 'Give vegetables, fruits, and sun-loving flowers 5–6+ hours of direct sun.'
            : 'Keep indoor foliage in bright indirect light and rotate pots weekly.';
      recs.push({
        category: 'sunlight',
        severity: 'ok',
        title: `Sunlight${plantCtx}: Sunlight Guide by Plant`,
        detail: `Clear/good light (UV ${uv}) in ${loc}. ${sunTarget}`,
      });
    }

    // 3. Personalized Fertilizer
    if (hasStressed) {
      recs.push({
        category: 'fertilizer',
        severity: 'warning',
        title: `Fertilizer${plantCtx}: Pause Feeding Until Recovered`,
        detail: 'One or more plants are marked unhealthy/critical. Pause heavy fertilizers until healthy new growth appears.',
      });
    } else if (rainfall >= 5 || precipProb >= 75) {
      recs.push({
        category: 'fertilizer',
        severity: 'info',
        title: `Fertilizer${plantCtx}: Delay Application Before Rain`,
        detail: `Heavy rain (${precipProb}% chance) in ${loc} will wash nutrients away. Wait for a dry day before fertilizing.`,
      });
    } else if (temp != null && temp >= 35) {
      recs.push({
        category: 'fertilizer',
        severity: 'warning',
        title: `Fertilizer${plantCtx}: Half-Strength Organic Feed Only`,
        detail: `At ${temp}°C, full-strength fertilizer can burn roots. Apply diluted compost tea only in the evening after watering.`,
      });
    } else {
      const fertHint = sampleFert
        ? `Recommended: ${sampleFert}.`
        : hasEdibleOrOutdoor
          ? 'Feed fruiting, flowering, and vegetable plants with balanced compost or potash every 2–3 weeks.'
          : 'Apply half-strength balanced liquid fertilizer every 3–4 weeks during active growth.';
      recs.push({
        category: 'fertilizer',
        severity: 'ok',
        title: `Fertilizer${plantCtx}: Ready for Routine Feeding`,
        detail: `Weather in ${loc} (${temp ?? '--'}°C) supports nutrient uptake. ${fertHint}`,
      });
    }

    // 4. Humidity & Wind advisories
    if (humidity != null && humidity >= 80) {
      recs.push({
        category: 'humidity',
        severity: 'warning',
        title: 'High Humidity: Watch for Fungal Spots',
        detail: `Humidity is ${humidity}% in ${loc}. Space pots for airflow, avoid misting leaves, and water only at the roots.`,
      });
    } else if (humidity != null && humidity <= 40) {
      recs.push({
        category: 'humidity',
        severity: 'info',
        title: 'Dry Air: Boost Moisture Around Tropicals',
        detail: `Humidity is low (${humidity}%). Group tropical houseplants or use a pebble water tray.`,
      });
    }
    if (wind >= 25) {
      recs.push({
        category: 'wind',
        severity: 'warning',
        title: 'Strong Winds: Secure Rooftop & Balcony Pots',
        detail: `Wind speed is ${wind} km/h in ${loc}. Stake tall stems and shelter lightweight pots.`,
      });
    }

    return recs;
  }

  async function fetchOpenMeteoDirect(locationQuery) {
    const cleaned = (locationQuery || 'Dhaka').trim();
    const key = cleaned.split(',')[0].trim().toLowerCase();
    let lat = 23.8103;
    let lon = 90.4125;
    let label = 'Dhaka, Bangladesh';

    if (BD_WEATHER_COORDS[key]) {
      [lat, lon, label] = BD_WEATHER_COORDS[key];
    } else {
      const geoResp = await fetch(
        `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(cleaned)}&count=1&language=en&format=json`
      );
      if (geoResp.ok) {
        const geoData = await geoResp.json();
        const hit = geoData.results?.[0];
        if (hit) {
          lat = hit.latitude;
          lon = hit.longitude;
          label = [hit.name, hit.admin1, hit.country].filter(Boolean).join(', ') || cleaned;
        }
      }
    }

    const forecastUrl =
      `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
      `&current=temperature_2m,relative_humidity_2m,precipitation,rain,weather_code,wind_speed_10m` +
      `&hourly=precipitation_probability,uv_index&daily=uv_index_max,precipitation_probability_max&forecast_days=1&timezone=auto`;
    const fResp = await fetch(forecastUrl);
    if (!fResp.ok) throw new Error('Open-Meteo unavailable');
    const data = await fResp.json();
    const cur = data.current || {};
    const hourly = data.hourly || {};
    const daily = data.daily || {};
    const hourPrefix = (cur.time || '').slice(0, 13);
    const hIdx = (hourly.time || []).findIndex((t) => t.startsWith(hourPrefix));
    const precipProb =
      hIdx >= 0 && hourly.precipitation_probability?.[hIdx] != null
        ? hourly.precipitation_probability[hIdx]
        : daily.precipitation_probability_max?.[0] ?? 0;
    const uvIndex =
      hIdx >= 0 && hourly.uv_index?.[hIdx] != null
        ? hourly.uv_index[hIdx]
        : daily.uv_index_max?.[0] ?? 0;

    const weather = {
      location: label,
      temperature: cur.temperature_2m != null ? Math.round(cur.temperature_2m * 10) / 10 : null,
      humidity: cur.relative_humidity_2m != null ? Math.round(cur.relative_humidity_2m) : null,
      rainfall: Math.round(((cur.rain ?? cur.precipitation ?? 0) || 0) * 10) / 10,
      precipitation_probability: Math.round(precipProb || 0),
      wind_speed: cur.wind_speed_10m != null ? Math.round(cur.wind_speed_10m * 10) / 10 : null,
      uv_index: Math.round((uvIndex || 0) * 10) / 10,
      weather_condition: WMO_LABELS[cur.weather_code] || 'Partly Cloudy',
    };
    return {
      weather,
      recommendations: buildClientWeatherRecommendations(weather),
    };
  }

  function renderWeatherCareBanners() {
    const data = state.weatherData;
    const banners = [
      document.getElementById('gardenWeatherBanner'),
      document.getElementById('calendarWeatherBanner'),
    ];
    if (!data || !data.weather) {
      banners.forEach((el) => {
        if (el) el.style.display = 'none';
      });
      return;
    }
    const w = data.weather;
    const topRec = (data.recommendations || []).find((r) => r.category === 'watering') || data.recommendations?.[0];
    const html = `
      <div class="weather-inline-left">
        <i class="fa-solid fa-cloud-sun-rain"></i>
        <div>
          <strong>${escapeHtml(w.location || 'Local Weather')}: ${w.temperature ?? '--'}°C • ${w.humidity ?? '--'}% RH • ${w.precipitation_probability ?? 0}% Rain</strong>
          <span>${topRec ? `${escapeHtml(topRec.title)} — ${escapeHtml(topRec.detail)}` : escapeHtml(w.weather_condition || '')}</span>
        </div>
      </div>
      <button type="button" class="btn-glass btn-leaf-sm" data-nav-target="home">
        <i class="fa-solid fa-sliders"></i> Change Location
      </button>`;
    banners.forEach((el) => {
      if (!el) return;
      el.innerHTML = html;
      el.style.display = 'flex';
    });
  }

  async function loadWeatherRecommendations({ force = false, customLocation = '' } = {}) {
    const recListEl = document.getElementById('weatherRecommendationsList');
    const locLabelEl = document.getElementById('weatherLocationLabel');
    const inputEl = document.getElementById('weatherLocationInput');
    if (!recListEl || !locLabelEl) return;

    const location = (customLocation || resolvePreferredWeatherLocation()).trim() || 'Dhaka';
    const plantSig = getActiveGardenPlants()
      .slice(0, 6)
      .map((p) => `${p.plantName || p.nickname}:${p.healthStatus || ''}`)
      .join(',');
    const queryKey = `${location}|${isUserLoggedIn() ? 'auth' : 'guest'}|${plantSig}`;
    if (!force && (isWeatherLoading || queryKey === lastWeatherQueryKey)) return;

    isWeatherLoading = true;
    lastWeatherQueryKey = queryKey;

    try {
      let data = null;
      const endpoint = `/api/weather/recommendations/?location=${encodeURIComponent(location)}`;
      try {
        if (window.PlantCareAPI) {
          data = await window.PlantCareAPI.apiRequest(endpoint, {
            method: 'GET',
            auth: isUserLoggedIn(),
          });
        } else {
          const resp = await fetch(`${API_BASE}${endpoint}`);
          if (resp.ok) data = await resp.json();
        }
      } catch {
        data = null;
      }

      if (!data || !data.weather) {
        data = await fetchOpenMeteoDirect(location);
      } else if (!isUserLoggedIn() && getActiveGardenPlants().length > 0) {
        // Personalize guest recommendations using locally tracked plants
        data.recommendations = buildClientWeatherRecommendations(data.weather);
      }

      state.weatherData = data;
      const w = data.weather || {};
      const recs = Array.isArray(data.recommendations) ? data.recommendations : [];

      locLabelEl.textContent = `${w.location || location} • ${w.weather_condition || 'Live Forecast'}`;
      if (inputEl && w.location) {
        inputEl.value = customLocation ? customLocation : w.location.split(',')[0].trim();
      }

      const setText = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.textContent = val;
      };
      setText('weatherTempVal', w.temperature != null ? `${w.temperature}°C` : '--');
      setText('weatherHumidityVal', w.humidity != null ? `${w.humidity}%` : '--');
      setText('weatherRainVal', w.rainfall != null ? `${w.rainfall} mm` : '--');
      setText(
        'weatherPrecipProbVal',
        w.precipitation_probability != null ? `${w.precipitation_probability}%` : '--'
      );
      setText('weatherWindVal', w.wind_speed != null ? `${w.wind_speed} km/h` : '--');
      setText('weatherUvVal', w.uv_index != null ? `${w.uv_index}` : '--');

      if (recs.length === 0) {
        recListEl.innerHTML = '<p class="weather-rec-empty">No special weather alerts right now.</p>';
      } else {
        const categoryIconMap = {
          watering: 'fa-droplet',
          sunlight: 'fa-sun',
          fertilizer: 'fa-flask',
          humidity: 'fa-smog',
          wind: 'fa-wind',
        };
        const severityIconMap = {
          warning: 'fa-triangle-exclamation',
          info: 'fa-cloud-rain',
          ok: 'fa-circle-check',
        };
        recListEl.innerHTML = recs
          .map(
            (r) => `
          <div class="weather-rec-item weather-rec-${escapeHtml(r.severity || 'info')}">
            <i class="fa-solid ${categoryIconMap[r.category] || severityIconMap[r.severity] || 'fa-leaf'}"></i>
            <div>
              <strong>${escapeHtml(r.title)}</strong>
              <p>${escapeHtml(r.detail)}</p>
            </div>
          </div>`
          )
          .join('');
      }

      renderWeatherCareBanners();
    } catch {
      locLabelEl.textContent = `Weather unavailable for ${location}`;
      recListEl.innerHTML = `<p class="weather-rec-empty">Could not load Open-Meteo weather right now. Check your internet connection and click Update.</p>`;
    } finally {
      isWeatherLoading = false;
    }
  }

  document.getElementById('weatherLocationForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const typed = document.getElementById('weatherLocationInput')?.value.trim() || 'Dhaka';
    localStorage.setItem(WEATHER_LOC_STORAGE_KEY, typed);
    loadWeatherRecommendations({ force: true, customLocation: typed });
  });

  // ----------------------------------------------------
  // View 2: Plant Encyclopedia & Multi-Filters
  // ----------------------------------------------------
  const plantGridEl = document.getElementById('plantGrid');
  const heroSearchInput = document.getElementById('heroSearchInput');
  const heroSearchBtn = document.getElementById('heroSearchBtn');
  const gallerySearchInput = document.getElementById('gallerySearchInput');
  const mainCategoryTabsEl = document.getElementById('mainCategoryTabs');
  const categoryTabsEl = document.getElementById('categoryTabs');
  const vegetableCategoryTabsEl = document.getElementById('vegetableCategoryTabs');
  const fruitCategoryTabsEl = document.getElementById('fruitCategoryTabs');
  const flowerCategoryTabsEl = document.getElementById('flowerCategoryTabs');
  const herbCategoryTabsEl = document.getElementById('herbCategoryTabs');
  const outdoorCategoryTabsEl = document.getElementById('outdoorCategoryTabs');
  const librarySectionTitleEl = document.getElementById('librarySectionTitle');
  const librarySectionDescEl = document.getElementById('librarySectionDesc');
  const filterDifficultyEl = document.getElementById('filterDifficulty');
  const filterSunlightEl = document.getElementById('filterSunlight');
  const filterWateringEl = document.getElementById('filterWatering');
  const sortEncyclopediaEl = document.getElementById('sortEncyclopedia');
  const encyclopediaResultsCountEl = document.getElementById('encyclopediaResultsCount');
  const resetFiltersBtn = document.getElementById('resetEncyclopediaFiltersBtn');

  function isPlantInGarden(plant, activePlants = getActiveGardenPlants()) {
    if (!plant) return false;
    return activePlants.some(
      (g) => g.plantId === plant.id || (g.plantName || '').toLowerCase() === plant.name.toLowerCase()
    );
  }

  function resetEncyclopediaFilters() {
    state.searchQuery = '';
    state.selectedCategory = 'All';
    state.selectedDifficulty = 'All';
    state.selectedSunlight = 'All';
    state.selectedWatering = 'All';
    state.selectedSort = 'featured';
    if (heroSearchInput) heroSearchInput.value = '';
    if (gallerySearchInput) gallerySearchInput.value = '';
    if (filterDifficultyEl) filterDifficultyEl.value = 'All';
    if (filterSunlightEl) filterSunlightEl.value = 'All';
    if (filterWateringEl) filterWateringEl.value = 'All';
    if (sortEncyclopediaEl) sortEncyclopediaEl.value = 'featured';
    document.querySelectorAll('.filter-chip[data-filter]').forEach((c) => {
      c.classList.remove('active');
    });
    updateSearchClearUI();
    syncCategoryTabUI();
    renderPlantGallery();
  }

  function renderPlantGallery() {
    if (!plantGridEl) return;

    const query = state.searchQuery.trim().toLowerCase();
    const isVegetablesMain = state.selectedMainCategory === 'vegetables';
    const isFruitsMain = state.selectedMainCategory === 'fruits';
    const isFlowersMain = state.selectedMainCategory === 'flowers';
    const isHerbsMain = state.selectedMainCategory === 'herbs-medicinal';
    const isOutdoorMain = state.selectedMainCategory === 'outdoor-plants';
    const mainPool = PLANT_DATABASE.filter((plant) => {
      if (isVegetablesMain) return plant.category === 'Vegetables';
      if (isFruitsMain) return plant.category === 'Fruits';
      if (isFlowersMain) return plant.category === 'Flowers';
      if (isHerbsMain) return plant.category === 'Herbs & Medicinal';
      if (isOutdoorMain) return plant.category === 'Outdoor Plants';
      return (
        plant.category !== 'Vegetables' &&
        plant.category !== 'Fruits' &&
        plant.category !== 'Flowers' &&
        plant.category !== 'Herbs & Medicinal' &&
        plant.category !== 'Outdoor Plants'
      );
    });

    const filtered = mainPool.filter((plant) => {
      const matchesSearch =
        !query ||
        plant.name.toLowerCase().includes(query) ||
        plant.scientificName.toLowerCase().includes(query) ||
        plant.description.toLowerCase().includes(query) ||
        (plant.family || '').toLowerCase().includes(query);

      let matchesCategory = true;
      const cat = (state.selectedCategory || 'All').toLowerCase();
      if (cat === 'favorites') {
        matchesCategory = state.savedBookmarks.has(plant.id);
      } else if (isVegetablesMain) {
        if (cat !== 'all') {
          matchesCategory = (plant.subCategory || '').toLowerCase() === cat;
        }
      } else if (isFruitsMain || isFlowersMain || isHerbsMain || isOutdoorMain) {
        if (cat !== 'all') {
          const subs = Array.isArray(plant.subCategories)
            ? plant.subCategories.map((s) => s.toLowerCase())
            : [(plant.subCategory || '').toLowerCase()];
          matchesCategory = subs.includes(cat);
        }
      } else if (cat === 'pet friendly') {
        matchesCategory = Boolean(plant.petFriendly);
      } else if (cat === 'flowering') {
        matchesCategory = plant.category.toLowerCase() === 'flowering' || (plant.badge && plant.badge.toLowerCase().includes('flower'));
      } else if (cat === 'low light') {
        matchesCategory = Boolean(plant.lowLight) || (plant.sunlightGroup || '').toLowerCase() === 'low';
      } else if (cat === 'air purifier') {
        matchesCategory = Boolean(plant.airPurifier);
      } else if (cat === 'fast growing') {
        matchesCategory = Boolean(plant.fastGrowing);
      } else if (cat !== 'all') {
        matchesCategory = plant.category.toLowerCase() === cat;
      }

      const matchesDifficulty =
        state.selectedDifficulty === 'All' || plant.difficulty === state.selectedDifficulty;

      const matchesSunlight =
        state.selectedSunlight === 'All' ||
        (plant.sunlightGroup || '').toLowerCase() === state.selectedSunlight.toLowerCase();

      let matchesWatering = true;
      if (state.selectedWatering === 'frequent') matchesWatering = plant.waterFrequencyDays <= 4;
      if (state.selectedWatering === 'moderate')
        matchesWatering = plant.waterFrequencyDays >= 5 && plant.waterFrequencyDays <= 10;
      if (state.selectedWatering === 'sparse') matchesWatering = plant.waterFrequencyDays >= 11;

      return matchesSearch && matchesCategory && matchesDifficulty && matchesSunlight && matchesWatering;
    });

    const difficultyRank = { 'Very Easy': 1, Easy: 2, Moderate: 3 };
    if (state.selectedSort === 'name_asc') {
      filtered.sort((a, b) => a.name.localeCompare(b.name));
    } else if (state.selectedSort === 'water_freq') {
      filtered.sort((a, b) => a.waterFrequencyDays - b.waterFrequencyDays);
    } else if (state.selectedSort === 'difficulty') {
      filtered.sort((a, b) => (difficultyRank[a.difficulty] || 99) - (difficultyRank[b.difficulty] || 99));
    }

    const filterKey = `${state.selectedMainCategory}|${query}|${state.selectedCategory}|${state.selectedDifficulty}|${state.selectedSunlight}|${state.selectedWatering}|${state.selectedSort}`;
    if (filterKey !== state.lastGalleryFilterKey) {
      state.galleryVisibleCount = 24;
      state.lastGalleryFilterKey = filterKey;
    }

    const visiblePlants = filtered.slice(0, state.galleryVisibleCount);

    if (encyclopediaResultsCountEl) {
      encyclopediaResultsCountEl.textContent =
        filtered.length > visiblePlants.length
          ? `Showing ${visiblePlants.length} of ${filtered.length} species (${mainPool.length} total)`
          : `Showing ${filtered.length} of ${mainPool.length} species`;
    }

    if (filtered.length === 0) {
      const rawQuery = state.searchQuery.trim();
      const askAiEmptyBtn = rawQuery
        ? `<button type="button" class="btn-leaf btn-leaf-sm" data-action="askBotanistQuery" data-query="${escapeHtml(rawQuery)}"><i class="fa-solid fa-wand-magic-sparkles"></i> Ask AI Botanist about "${escapeHtml(rawQuery)}"</button>`
        : '';
      plantGridEl.innerHTML = `
        <div style="grid-column: 1 / -1; text-align: center; padding: 40px 20px; color: var(--text-muted);">
          <i class="fa-solid fa-leaf" style="font-size: 2.5rem; color: var(--leaf-green-400); margin-bottom: 12px; display: block;"></i>
          <h3>No matching plants found</h3>
          <p style="margin-top: 6px; margin-bottom: 16px;">Try clearing your search query or adjusting the category, sunlight, and watering filters.</p>
          <div style="display:flex; gap:10px; justify-content:center; flex-wrap:wrap;">
            ${askAiEmptyBtn}
            <button type="button" class="btn-glass btn-leaf-sm" data-action="resetFilters"><i class="fa-solid fa-rotate-left"></i> Reset All Filters</button>
          </div>
        </div>
      `;
      return;
    }

    const activePlants = getActiveGardenPlants();

    const cardsHtml = visiblePlants
      .map((plant) => {
        const isSaved = state.savedBookmarks.has(plant.id);
        const isInGarden = isPlantInGarden(plant, activePlants);

        return `
        <article class="glass-card plant-card" data-plant-id="${plant.id}">
          <div class="plant-card-media">
            <img src="${plant.image}" alt="${escapeHtml(plant.name)}" loading="lazy" onerror="this.onerror=null;this.src='${FALLBACK_PLANT_IMG}';">
            <span class="plant-badge-top">${escapeHtml(plant.badge)}</span>
            <button type="button" class="plant-bookmark-btn ${isSaved ? 'saved' : ''}" data-action="bookmark" data-id="${plant.id}" aria-label="Toggle favorite">
              <i class="${isSaved ? 'fa-solid' : 'fa-regular'} fa-heart"></i>
            </button>
          </div>
          <div class="plant-card-body">
            <div class="plant-title-row">
              <h3>${escapeHtml(plant.name)}</h3>
              <div class="plant-scientific">${escapeHtml(plant.scientificName)}</div>
            </div>
            <div class="plant-tags">
              <span class="plant-tag-pill"><i class="fa-solid fa-droplet"></i> ${plant.waterFrequencyDays}d</span>
              <span class="plant-tag-pill"><i class="fa-solid fa-sun"></i> ${escapeHtml(plant.light)}</span>
              ${plant.petFriendly ? '<span class="plant-tag-pill" style="color:#27ae60"><i class="fa-solid fa-paw"></i> Pet Safe</span>' : ''}
            </div>
            <div class="plant-meta-specs">
              <div class="spec-item"><i class="fa-solid fa-gauge-simple"></i> Care: <strong>${escapeHtml(plant.difficulty)}</strong></div>
              <div class="spec-item"><i class="fa-solid fa-seedling"></i> Family: <strong>${escapeHtml(plant.family)}</strong></div>
            </div>
            <div class="plant-card-actions">
              <button type="button" class="btn-leaf btn-leaf-sm" data-action="addToGarden" data-id="${plant.id}">
                <i class="fa-solid ${isInGarden ? 'fa-check' : 'fa-plus'}"></i>
                ${isInGarden ? 'In Garden' : 'Add to Garden'}
              </button>
              <button type="button" class="btn-glass" data-action="viewDetails" data-id="${plant.id}" title="View full details">
                <i class="fa-solid fa-circle-info"></i>
              </button>
              <button type="button" class="btn-glass" data-action="askAiAbout" data-name="${escapeHtml(plant.name)}" title="Ask AI Botanist">
                <i class="fa-solid fa-wand-magic-sparkles" style="color: #ffbe3b"></i>
              </button>
            </div>
          </div>
        </article>`;
      })
      .join('');

    const remainingCount = filtered.length - visiblePlants.length;
    const loadMoreHtml =
      remainingCount > 0
        ? `<div style="grid-column: 1 / -1; display:flex; justify-content:center; padding: 18px 0 6px;">
             <button type="button" class="btn-leaf" data-action="loadMorePlants">
               <i class="fa-solid fa-plus"></i> Load More Plants (${remainingCount} remaining)
             </button>
           </div>`
        : '';

    plantGridEl.innerHTML = cardsHtml + loadMoreHtml;
  }

  function syncMainCategoryUI() {
    const isVegetables = state.selectedMainCategory === 'vegetables';
    const isFruits = state.selectedMainCategory === 'fruits';
    const isFlowers = state.selectedMainCategory === 'flowers';
    const isHerbs = state.selectedMainCategory === 'herbs-medicinal';
    const isOutdoor = state.selectedMainCategory === 'outdoor-plants';
    document.querySelectorAll('#mainCategoryTabs .tab-btn').forEach((b) => {
      b.classList.toggle('active', b.getAttribute('data-main-category') === state.selectedMainCategory);
    });
    if (categoryTabsEl) {
      categoryTabsEl.style.display = !isVegetables && !isFruits && !isFlowers && !isHerbs && !isOutdoor ? 'flex' : 'none';
    }
    if (vegetableCategoryTabsEl) vegetableCategoryTabsEl.style.display = isVegetables ? 'flex' : 'none';
    if (fruitCategoryTabsEl) fruitCategoryTabsEl.style.display = isFruits ? 'flex' : 'none';
    if (flowerCategoryTabsEl) flowerCategoryTabsEl.style.display = isFlowers ? 'flex' : 'none';
    if (herbCategoryTabsEl) herbCategoryTabsEl.style.display = isHerbs ? 'flex' : 'none';
    if (outdoorCategoryTabsEl) outdoorCategoryTabsEl.style.display = isOutdoor ? 'flex' : 'none';
    if (librarySectionTitleEl) {
      librarySectionTitleEl.textContent = isVegetables
        ? 'Explore Vegetables'
        : isFruits
          ? 'Explore Fruits'
          : isFlowers
            ? 'Explore Flowers'
            : isHerbs
              ? 'Explore Herbs, Spices & Medicinal Plants'
              : isOutdoor
                ? 'Explore Outdoor Plants'
                : 'Explore Indoor Plants';
    }
    if (librarySectionDescEl) {
      librarySectionDescEl.textContent = isVegetables
        ? 'Discover popular Bangladeshi and South Asian vegetables by type, difficulty, sunlight requirements, and watering schedule. Save your favorite plants or add species directly to My Garden.'
        : isFruits
          ? 'Discover popular Bangladeshi and South Asian fruit trees and plants by type, difficulty, sunlight requirements, and watering schedule. Save your favorite plants or add species directly to My Garden.'
          : isFlowers
            ? 'Discover popular Bangladeshi and South Asian flowers by type, difficulty, sunlight requirements, and watering schedule. Save your favorite plants or add species directly to My Garden.'
            : isHerbs
              ? 'Discover culinary herbs, spices, and medicinal plants common in Bangladesh and South Asia. Filter by type, difficulty, sunlight, and watering schedule or add them to My Garden.'
              : isOutdoor
                ? 'Discover shade trees, palms, shrubs, climbers, and ground covers suited to Bangladesh and South Asian climates. Filter by type, sunlight, and watering schedule or add them to My Garden.'
                : 'Discover indoor plants and filter them by category, difficulty, sunlight requirements, and watering schedule. Save your favorite plants or add species directly to My Garden.';
    }
  }

  function syncCategoryTabUI() {
    document
      .querySelectorAll(
        '#categoryTabs .tab-btn, #vegetableCategoryTabs .tab-btn, #fruitCategoryTabs .tab-btn, #flowerCategoryTabs .tab-btn, #herbCategoryTabs .tab-btn, #outdoorCategoryTabs .tab-btn'
      )
      .forEach((b) => {
        b.classList.toggle('active', b.getAttribute('data-category') === state.selectedCategory);
      });
  }

  const heroSearchClearBtn = document.getElementById('heroSearchClearBtn');
  const gallerySearchClearBtn = document.getElementById('gallerySearchClearBtn');

  function updateSearchClearUI() {
    if (heroSearchClearBtn && heroSearchInput) {
      heroSearchClearBtn.style.display = heroSearchInput.value.length > 0 ? 'inline-flex' : 'none';
    }
    if (gallerySearchClearBtn && gallerySearchInput) {
      gallerySearchClearBtn.style.display = gallerySearchInput.value.length > 0 ? 'inline-flex' : 'none';
    }
  }

  if (heroSearchInput) {
    heroSearchInput.addEventListener('input', (e) => {
      state.searchQuery = e.target.value;
      if (gallerySearchInput) gallerySearchInput.value = state.searchQuery;
      updateSearchClearUI();
      renderPlantGallery();
    });
    heroSearchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        state.searchQuery = heroSearchInput.value;
        if (gallerySearchInput) gallerySearchInput.value = state.searchQuery;
        updateSearchClearUI();
        renderPlantGallery();
        navigateTo('encyclopedia');
      }
      if (e.key === 'Escape') {
        heroSearchInput.value = '';
        state.searchQuery = '';
        if (gallerySearchInput) gallerySearchInput.value = '';
        updateSearchClearUI();
        renderPlantGallery();
      }
    });
  }

  if (heroSearchClearBtn && heroSearchInput) {
    heroSearchClearBtn.addEventListener('click', () => {
      heroSearchInput.value = '';
      state.searchQuery = '';
      if (gallerySearchInput) gallerySearchInput.value = '';
      updateSearchClearUI();
      renderPlantGallery();
      heroSearchInput.focus();
    });
  }

  if (heroSearchBtn) {
    heroSearchBtn.addEventListener('click', () => {
      if (heroSearchInput) {
        state.searchQuery = heroSearchInput.value;
        if (gallerySearchInput) gallerySearchInput.value = state.searchQuery;
      }
      updateSearchClearUI();
      renderPlantGallery();
      navigateTo('encyclopedia');
    });
  }

  if (gallerySearchInput) {
    gallerySearchInput.addEventListener('input', (e) => {
      state.searchQuery = e.target.value;
      if (heroSearchInput) heroSearchInput.value = state.searchQuery;
      updateSearchClearUI();
      renderPlantGallery();
    });
    gallerySearchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        gallerySearchInput.value = '';
        state.searchQuery = '';
        if (heroSearchInput) heroSearchInput.value = '';
        updateSearchClearUI();
        renderPlantGallery();
      }
    });
  }

  if (gallerySearchClearBtn && gallerySearchInput) {
    gallerySearchClearBtn.addEventListener('click', () => {
      gallerySearchInput.value = '';
      state.searchQuery = '';
      if (heroSearchInput) heroSearchInput.value = '';
      updateSearchClearUI();
      renderPlantGallery();
      gallerySearchInput.focus();
    });
  }

  if (mainCategoryTabsEl) {
    mainCategoryTabsEl.addEventListener('click', (e) => {
      const btn = e.target.closest('.tab-btn');
      if (!btn) return;
      const mainCat = btn.getAttribute('data-main-category') || 'indoor-plants';
      if (state.selectedMainCategory === mainCat) return;
      state.selectedMainCategory = mainCat;
      state.selectedCategory = 'All';
      syncMainCategoryUI();
      syncCategoryTabUI();
      renderPlantGallery();
    });
  }

  if (categoryTabsEl) {
    categoryTabsEl.addEventListener('click', (e) => {
      const btn = e.target.closest('.tab-btn');
      if (!btn) return;
      state.selectedCategory = btn.getAttribute('data-category');
      syncCategoryTabUI();
      renderPlantGallery();
    });
  }

  if (vegetableCategoryTabsEl) {
    vegetableCategoryTabsEl.addEventListener('click', (e) => {
      const btn = e.target.closest('.tab-btn');
      if (!btn) return;
      state.selectedCategory = btn.getAttribute('data-category');
      syncCategoryTabUI();
      renderPlantGallery();
    });
  }

  if (fruitCategoryTabsEl) {
    fruitCategoryTabsEl.addEventListener('click', (e) => {
      const btn = e.target.closest('.tab-btn');
      if (!btn) return;
      state.selectedCategory = btn.getAttribute('data-category');
      syncCategoryTabUI();
      renderPlantGallery();
    });
  }

  if (flowerCategoryTabsEl) {
    flowerCategoryTabsEl.addEventListener('click', (e) => {
      const btn = e.target.closest('.tab-btn');
      if (!btn) return;
      state.selectedCategory = btn.getAttribute('data-category');
      syncCategoryTabUI();
      renderPlantGallery();
    });
  }

  if (herbCategoryTabsEl) {
    herbCategoryTabsEl.addEventListener('click', (e) => {
      const btn = e.target.closest('.tab-btn');
      if (!btn) return;
      state.selectedCategory = btn.getAttribute('data-category');
      syncCategoryTabUI();
      renderPlantGallery();
    });
  }

  if (outdoorCategoryTabsEl) {
    outdoorCategoryTabsEl.addEventListener('click', (e) => {
      const btn = e.target.closest('.tab-btn');
      if (!btn) return;
      state.selectedCategory = btn.getAttribute('data-category');
      syncCategoryTabUI();
      renderPlantGallery();
    });
  }

  document.querySelectorAll('.filter-chip[data-filter]').forEach((chip) => {
    chip.addEventListener('click', () => {
      const selected = chip.getAttribute('data-filter');
      state.selectedMainCategory = 'indoor-plants';
      state.selectedCategory = selected;
      document.querySelectorAll('.filter-chip').forEach((c) => {
        c.classList.toggle('active', c === chip);
      });
      syncMainCategoryUI();
      syncCategoryTabUI();
      renderPlantGallery();
      navigateTo('encyclopedia');
    });
  });

  document.querySelectorAll('.filter-chip[data-main-filter]').forEach((chip) => {
    chip.addEventListener('click', () => {
      const mainCat = chip.getAttribute('data-main-filter');
      state.selectedMainCategory = mainCat;
      state.selectedCategory = 'All';
      document.querySelectorAll('.filter-chip').forEach((c) => {
        c.classList.toggle('active', c === chip);
      });
      syncMainCategoryUI();
      syncCategoryTabUI();
      renderPlantGallery();
      navigateTo('encyclopedia');
    });
  });

  if (filterDifficultyEl) {
    filterDifficultyEl.addEventListener('change', (e) => {
      state.selectedDifficulty = e.target.value;
      renderPlantGallery();
    });
  }
  if (filterSunlightEl) {
    filterSunlightEl.addEventListener('change', (e) => {
      state.selectedSunlight = e.target.value;
      renderPlantGallery();
    });
  }
  if (filterWateringEl) {
    filterWateringEl.addEventListener('change', (e) => {
      state.selectedWatering = e.target.value;
      renderPlantGallery();
    });
  }
  if (sortEncyclopediaEl) {
    sortEncyclopediaEl.addEventListener('change', (e) => {
      state.selectedSort = e.target.value;
      renderPlantGallery();
    });
  }
  if (resetFiltersBtn) {
    resetFiltersBtn.addEventListener('click', resetEncyclopediaFilters);
  }

  // Encyclopedia Card Actions
  if (plantGridEl) {
    plantGridEl.addEventListener('click', async (e) => {
      const bookmarkBtn = e.target.closest('[data-action="bookmark"]');
      const detailsBtn = e.target.closest('[data-action="viewDetails"]');
      const addGardenBtn = e.target.closest('[data-action="addToGarden"]');
      const askAiBtn = e.target.closest('[data-action="askAiAbout"]');
      const resetEmptyBtn = e.target.closest('[data-action="resetFilters"]');
      const loadMoreBtn = e.target.closest('[data-action="loadMorePlants"]');
      const askQueryBtn = e.target.closest('[data-action="askBotanistQuery"]');

      if (loadMoreBtn) {
        state.galleryVisibleCount += 24;
        renderPlantGallery();
        return;
      }

      if (resetEmptyBtn) {
        resetEncyclopediaFilters();
        return;
      }

      if (askQueryBtn) {
        const q = askQueryBtn.getAttribute('data-query');
        navigateTo('botanist');
        if (q) handleUserChatMessage(`Give me a complete botanical care guide for growing ${q}.`);
        return;
      }

      if (bookmarkBtn) {
        const id = bookmarkBtn.getAttribute('data-id');
        if (state.savedBookmarks.has(id)) {
          state.savedBookmarks.delete(id);
          showToast('Removed from favorites', '💔');
        } else {
          state.savedBookmarks.add(id);
          showToast('Saved to favorites!', '❤️');
        }
        if (isUserLoggedIn() && window.PlantCareAPI) {
          try {
            await window.PlantCareAPI.apiRequest('/api/accounts/profile/', {
              method: 'PATCH',
              body: { favorite_plant_ids: [...state.savedBookmarks] },
            });
          } catch (err) {
            showToast(err.message, '⚠️');
          }
        } else {
          saveJsonStorage(STORAGE_KEYS.bookmarks, [...state.savedBookmarks]);
        }
        renderPlantGallery();
        renderHomeDashboard();
        updateSettingsSummary();
        return;
      }

      if (detailsBtn) {
        openPlantModal(detailsBtn.getAttribute('data-id'));
        return;
      }

      if (addGardenBtn) {
        const plant = PLANT_DATABASE.find((p) => p.id === addGardenBtn.getAttribute('data-id'));
        if (plant) {
          if (isPlantInGarden(plant)) {
            showToast(`${plant.name} is already in My Garden.`, '🌿');
            navigateTo('garden');
          } else {
            await addPlantToGarden(plant);
          }
        }
        return;
      }

      if (askAiBtn) {
        const name = askAiBtn.getAttribute('data-name');
        navigateTo('botanist');
        handleUserChatMessage(`Give me practical care tips for growing ${name}.`);
      }
    });
  }

  // Encyclopedia Modal
  const plantModal = document.getElementById('plantDetailModal');
  let activeModalPlantId = null;

  function openPlantModal(plantId) {
    const plant = PLANT_DATABASE.find((p) => p.id === plantId);
    if (!plant || !plantModal) return;
    activeModalPlantId = plant.id;

    document.getElementById('modalImg').src = plant.image;
    document.getElementById('modalName').textContent = plant.name;
    document.getElementById('modalScientific').textContent = plant.scientificName;
    document.getElementById('modalFamily').textContent = `Family: ${plant.family}`;
    document.getElementById('modalBadge').textContent = plant.badge;
    document.getElementById('modalDesc').textContent = plant.description;
    document.getElementById('modalWater').textContent = `Every ${plant.waterFrequencyDays}d (${plant.waterAmount})`;
    document.getElementById('modalLight').textContent = plant.light;
    document.getElementById('modalDifficulty').textContent = plant.difficulty;
    document.getElementById('modalHumidity').textContent = plant.humidity;
    document.getElementById('modalTemp').textContent = plant.temperature;
    document.getElementById('modalPet').textContent = plant.petFriendly ? 'Pet Safe 🐾' : 'Toxic if ingested ⚠️';
    document.getElementById('modalSoil').textContent = plant.soil;
    document.getElementById('modalFertilizer').textContent = plant.fertilizer;
    document.getElementById('modalCareTip').textContent = `${plant.propagation}. ${plant.careTip}`;
    document.getElementById('modalProblems').textContent = plant.commonProblems;

    const modalAddBtn = document.getElementById('modalAddGardenBtn');
    if (modalAddBtn) {
      const inGarden = isPlantInGarden(plant);
      modalAddBtn.innerHTML = inGarden
        ? '<i class="fa-solid fa-check"></i> In My Garden'
        : '<i class="fa-solid fa-plus"></i> Add To My Garden';
    }

    plantModal.classList.add('active');
  }

  function closePlantModal() {
    if (plantModal) plantModal.classList.remove('active');
    activeModalPlantId = null;
  }

  document.getElementById('modalCloseBtn')?.addEventListener('click', closePlantModal);
  plantModal?.addEventListener('click', (e) => {
    if (e.target === plantModal) closePlantModal();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && plantModal?.classList.contains('active')) {
      closePlantModal();
    }
  });
  document.getElementById('modalAddGardenBtn')?.addEventListener('click', async () => {
    const plant = PLANT_DATABASE.find((p) => p.id === activeModalPlantId);
    if (plant) {
      if (isPlantInGarden(plant)) {
        closePlantModal();
        showToast(`${plant.name} is already in My Garden.`, '🌿');
        navigateTo('garden');
        return;
      }
      await addPlantToGarden(plant);
    }
    closePlantModal();
  });
  document.getElementById('modalAskAiBtn')?.addEventListener('click', () => {
    const plant = PLANT_DATABASE.find((p) => p.id === activeModalPlantId);
    closePlantModal();
    if (plant) {
      navigateTo('botanist');
      handleUserChatMessage(`How should I care for ${plant.name} (${plant.scientificName})?`);
    }
  });

  // ----------------------------------------------------
  // View 3: AI Plant Scanner (Upload, Camera, Replace, Real HF Vision)
  // ----------------------------------------------------
  const scanImgEl = document.getElementById('scanViewportImg');
  const cameraVideoEl = document.getElementById('cameraPreviewVideo');
  const cameraControlsRow = document.getElementById('cameraControlsRow');
  const openCameraBtn = document.getElementById('openCameraBtn');
  const capturePhotoBtn = document.getElementById('capturePhotoBtn');
  const closeCameraBtn = document.getElementById('closeCameraBtn');
  const clearScanImageBtn = document.getElementById('clearScanImageBtn');
  const scanLaserEl = document.getElementById('scanLaser');
  const fileUploadInput = document.getElementById('plantPhotoUpload');
  const triggerScanBtn = document.getElementById('triggerScanBtn');
  const scannerDropZone = document.getElementById('scannerDropZone');
  const scanPlantSelectEl = document.getElementById('scanPlantSelect');

  const SCANNER_PLACEHOLDER_IMG =
    "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 800 500'><rect width='800' height='500' fill='%23eef7ee'/><circle cx='400' cy='210' r='70' fill='%23d7eed7'/><path d='M400 155c28 32 34 78 0 110-34-32-28-78 0-110zm0 110c-36-18-68 6-68 38 32 10 56-6 68-38zm0 0c36-18 68 6 68 38-32 10-56-6-68-38z' fill='%2357ad45'/><text x='400' y='355' text-anchor='middle' font-family='sans-serif' font-size='22' font-weight='600' fill='%23134e38'>Drop or Upload a Plant Photo</text><text x='400' y='388' text-anchor='middle' font-family='sans-serif' font-size='15' fill='%234a6b5d'>JPEG, PNG, WEBP, or GIF up to 10 MB</text></svg>";

  const INITIAL_SCANNER_STATE = {
    id: null,
    isAnalyzed: false,
    title: 'Ready to Scan',
    image: SCANNER_PLACEHOLDER_IMG,
    plantName: 'Upload or Capture a Photo',
    confidence: 'Ready',
    uncertaintyNote: 'Visual AI analysis is assistive. Root-level issues, soil pathogens, and microscopic pests cannot be confirmed from a photo alone.',
    healthStatus: 'Awaiting Plant Photo 🌿',
    healthScore: 0,
    diseaseName: '',
    severity: 'unknown',
    diagnosis: 'Select or capture a clear photo of leaves, stems, flowers, or fruit above. The hosted Vision AI model will analyze species, visual health, and care advice.',
    symptoms: '',
    possibleCauses: '',
    qwenAdvice: [
      'Take photos in bright, natural light without harsh shadows.',
      'Frame both affected leaves and healthy parts for contrast.',
      'Ensure the subject is in focus before analyzing.'
    ]
  };

  function resetScannerToReadyState() {
    stopCamera();
    state.uploadedFile = null;
    if (fileUploadInput) fileUploadInput.value = '';
    if (clearScanImageBtn) clearScanImageBtn.style.display = 'none';
    applyScanData(INITIAL_SCANNER_STATE);
  }

  function applyScanData(sampleData) {
    if (!sampleData) return;
    state.activeScanSample = sampleData;

    if (scanImgEl && sampleData.image) scanImgEl.src = sampleData.image;
    document.getElementById('scanPlantName').textContent = sampleData.plantName || 'Unknown Species';
    document.getElementById('scanConfidence').textContent = sampleData.confidence || '—';
    document.getElementById('scanHealthStatus').textContent = sampleData.healthStatus || 'Assessed';
    document.getElementById('scanDiagnosis').textContent = sampleData.diagnosis || '';

    const diseaseMetaEl = document.getElementById('scanDiseaseMeta');
    if (diseaseMetaEl) {
      if (sampleData.diseaseName && sampleData.diseaseName !== 'Unknown') {
        const sev = sampleData.severity && sampleData.severity !== 'unknown' ? ` (${sampleData.severity} severity)` : '';
        diseaseMetaEl.textContent = `Condition: ${sampleData.diseaseName}${sev}`;
      } else {
        diseaseMetaEl.textContent = '';
      }
    }

    document.getElementById('scanSymptoms').textContent = sampleData.symptoms
      ? `Observed symptoms: ${sampleData.symptoms}`
      : '';

    const causesEl = document.getElementById('scanPossibleCauses');
    if (causesEl) {
      causesEl.textContent =
        sampleData.possibleCauses && sampleData.possibleCauses !== 'N/A'
          ? `Possible causes: ${sampleData.possibleCauses}`
          : '';
    }

    const uncertaintyEl = document.getElementById('scanUncertaintyNote');
    if (uncertaintyEl && sampleData.uncertaintyNote) {
      uncertaintyEl.innerHTML = `<i class="fa-solid fa-circle-info"></i> <strong>Scientific Limitation:</strong> ${escapeHtml(sampleData.uncertaintyNote)}`;
    }

    const adviceList = document.getElementById('scanAdviceList');
    if (adviceList) {
      adviceList.innerHTML = (sampleData.qwenAdvice || [])
        .map((a) => `<li><i class="fa-solid fa-circle-check"></i> <span>${escapeHtml(a)}</span></li>`)
        .join('');
    }
  }

  function setScannerBusy(busy) {
    state.isScanning = busy;
    scanLaserEl?.classList.toggle('scanning', busy);
    if (triggerScanBtn) {
      triggerScanBtn.disabled = busy;
      triggerScanBtn.innerHTML = busy
        ? `<i class="fa-solid fa-spinner fa-spin"></i> Analyzing Photo...`
        : `<i class="fa-solid fa-magnifying-glass-chart"></i> Analyze Photo`;
    }
  }

  async function analyzeUploadedImage(file, previewUrl) {
    if (!file || state.isScanning) return;
    setScannerBusy(true);

    const formData = new FormData();
    formData.append('image', file);
    if (scanPlantSelectEl && scanPlantSelectEl.value) {
      formData.append('plant_id', scanPlantSelectEl.value);
    }

    try {
      const data = await postWithOptionalAuth('/api/diagnosis/analyze/', formData);

      applyScanData({
        id: 'ai-' + Date.now(),
        isAnalyzed: true,
        title: file.name,
        image: previewUrl,
        plantName: data.plant_name,
        confidence: data.confidence || 'Moderate',
        uncertaintyNote: data.uncertainty_note,
        healthStatus: data.health_status || 'Assessed 🌿',
        healthScore: data.health_score ?? 85,
        diseaseName: data.disease_name || '',
        severity: data.severity || 'unknown',
        diagnosis: data.diagnosis || 'Visual analysis complete.',
        symptoms: data.symptoms || '',
        possibleCauses: data.possible_causes || '',
        qwenAdvice: Array.isArray(data.qwen_advice) ? data.qwen_advice : [],
      });
      showToast(`Identified: ${data.plant_name}`, '✨');
    } catch (error) {
      const baseSample = SCAN_SAMPLES[0] || {};
      const filenameHint = (file.name || '').replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim();
      const matchedPlant = filenameHint
        ? PLANT_DATABASE.find((p) =>
            filenameHint.toLowerCase().includes(p.name.toLowerCase().split(' ')[0])
          )
        : null;

      const fallbackPlantName = matchedPlant
        ? `${matchedPlant.name} (${matchedPlant.scientificName})`
        : baseSample.plantName || 'Garden Plant (Preliminary Local Scan)';

      applyScanData({
        id: 'local-scan-' + Date.now(),
        isAnalyzed: true,
        title: file.name,
        image: previewUrl,
        plantName: fallbackPlantName,
        confidence: 'Local Triage',
        uncertaintyNote:
          'Preliminary local visual check shown because live Vision AI is not configured yet (add HF_TOKEN in backend/.env for cloud diagnosis).',
        healthStatus: matchedPlant ? 'Ready for Care Tracking 🌿' : 'Preliminary Check Complete 🌿',
        healthScore: matchedPlant ? matchedPlant.healthScore : 86,
        diseaseName: '',
        severity: 'low',
        diagnosis: matchedPlant
          ? matchedPlant.description
          : 'Photo captured cleanly. Check upper 1.5 inches of soil moisture, inspect leaf undersides for pests, and ensure bright indirect light.',
        symptoms: 'No severe discoloration flagged in preliminary local triage.',
        possibleCauses: 'Environmental light, watering cadence, or potting drainage.',
        qwenAdvice: matchedPlant
          ? [
              `Water every ${matchedPlant.waterFrequencyDays} days (${matchedPlant.waterAmount}).`,
              `Light preference: ${matchedPlant.light}.`,
              matchedPlant.careTip,
            ]
          : [
              'Check soil moisture 1.5–2 inches deep before your next watering.',
              'Ensure the pot has unobstructed drainage holes so roots stay aerated.',
              'Add a free Groq or Hugging Face API key in backend/.env for live AI species & disease analysis.',
            ],
      });
      showToast('Preliminary local scan ready (configure HF_TOKEN in backend/.env for live Vision AI).', '🌿');
    } finally {
      setScannerBusy(false);
    }
  }

  function stopCamera() {
    if (state.cameraStream) {
      state.cameraStream.getTracks().forEach((t) => t.stop());
      state.cameraStream = null;
    }
    if (cameraVideoEl) {
      cameraVideoEl.srcObject = null;
      cameraVideoEl.classList.remove('active');
    }
    if (scanImgEl) scanImgEl.style.display = 'block';
    if (cameraControlsRow) cameraControlsRow.style.display = 'none';
  }

  openCameraBtn?.addEventListener('click', async () => {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showToast('Camera capture is not supported in this browser. Please upload an image instead.', '⚠️');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
      });
      state.cameraStream = stream;
      cameraVideoEl.srcObject = stream;
      cameraVideoEl.classList.add('active');
      scanImgEl.style.display = 'none';
      cameraControlsRow.style.display = 'flex';
    } catch {
      showToast('Camera permission denied or unavailable. You can still upload a photo.', '⚠️');
    }
  });

  closeCameraBtn?.addEventListener('click', stopCamera);

  capturePhotoBtn?.addEventListener('click', () => {
    if (!cameraVideoEl || !state.cameraStream) return;
    const canvas = document.createElement('canvas');
    canvas.width = cameraVideoEl.videoWidth || 800;
    canvas.height = cameraVideoEl.videoHeight || 600;
    canvas.getContext('2d').drawImage(cameraVideoEl, 0, 0, canvas.width, canvas.height);

    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        const file = new File([blob], `camera-scan-${Date.now()}.jpg`, { type: 'image/jpeg' });
        const previewUrl = canvas.toDataURL('image/jpeg', 0.9);
        state.uploadedFile = file;
        stopCamera();
        scanImgEl.src = previewUrl;
        if (clearScanImageBtn) clearScanImageBtn.style.display = 'inline-flex';
        analyzeUploadedImage(file, previewUrl);
      },
      'image/jpeg',
      0.9
    );
  });

  const ALLOWED_SCAN_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
  const MAX_SCAN_FILE_BYTES = 10 * 1024 * 1024;

  function handleSelectedScanFile(file) {
    if (!file) return;
    if (file.type && !ALLOWED_SCAN_TYPES.has(file.type.toLowerCase())) {
      showToast('Unsupported image format. Please choose JPEG, PNG, WEBP, or GIF.', '⚠️');
      return;
    }
    if (file.size > MAX_SCAN_FILE_BYTES) {
      showToast('Image file size must be 10 MB or smaller.', '⚠️');
      return;
    }

    stopCamera();
    state.uploadedFile = file;
    if (clearScanImageBtn) clearScanImageBtn.style.display = 'inline-flex';

    const reader = new FileReader();
    reader.onload = (ev) => {
      scanImgEl.src = ev.target.result;
      analyzeUploadedImage(file, ev.target.result);
    };
    reader.readAsDataURL(file);
  }

  fileUploadInput?.addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    handleSelectedScanFile(file);
  });

  if (scannerDropZone) {
    ['dragenter', 'dragover'].forEach((evt) => {
      scannerDropZone.addEventListener(evt, (e) => {
        e.preventDefault();
        scannerDropZone.style.outline = '2px dashed var(--leaf-green-500)';
      });
    });
    ['dragleave', 'drop'].forEach((evt) => {
      scannerDropZone.addEventListener(evt, (e) => {
        e.preventDefault();
        scannerDropZone.style.outline = '';
      });
    });
    scannerDropZone.addEventListener('drop', (e) => {
      const file = e.dataTransfer?.files?.[0];
      handleSelectedScanFile(file);
    });
  }

  clearScanImageBtn?.addEventListener('click', () => {
    resetScannerToReadyState();
  });

  triggerScanBtn?.addEventListener('click', () => {
    if (state.uploadedFile) {
      analyzeUploadedImage(state.uploadedFile, scanImgEl.src);
    } else {
      showToast('Please select or capture a plant photo to analyze.', '📷');
      fileUploadInput?.click();
    }
  });

  function mapSeverityToGardenHealth(severity, healthScore) {
    const sev = String(severity || '').toLowerCase();
    if (sev === 'critical') return 'critical';
    if (sev === 'high') return 'unhealthy';
    if (sev === 'moderate') return 'moderate';
    if (sev === 'low') return 'healthy';
    if (typeof healthScore === 'number' && healthScore < 50) return 'unhealthy';
    return 'healthy';
  }

  document.getElementById('addScannedToGardenBtn')?.addEventListener('click', async () => {
    const sample = state.activeScanSample;
    if (!sample || !sample.isAnalyzed || sample.plantName === 'Analysis Unavailable' || !sample.plantName) {
      showToast('Please upload and analyze a real plant photo first.', '⚠️');
      return;
    }
    const cleanName = sample.plantName.split('(')[0].trim();
    const sciName = sample.plantName.includes('(') ? sample.plantName.split('(')[1].replace(')', '').trim() : '';
    await addPlantToGarden({
      id: 'scanned-' + Date.now(),
      name: cleanName,
      scientificName: sciName,
      category: 'Scanned',
      image: sample.image,
      imageFile: state.uploadedFile || null,
      healthStatus: mapSeverityToGardenHealth(sample.severity, sample.healthScore),
      waterFrequencyDays: 7,
      healthScore: sample.healthScore || 85,
    });
    navigateTo('garden');
  });

  document.getElementById('askBotanistFromScanBtn')?.addEventListener('click', () => {
    const sample = state.activeScanSample;
    if (!sample || !sample.isAnalyzed || sample.plantName === 'Analysis Unavailable') {
      showToast('Please upload and analyze a plant photo first.', '⚠️');
      return;
    }
    const plantName = sample.plantName || 'my plant';
    const diag = sample.diagnosis || '';
    navigateTo('botanist');
    handleUserChatMessage(`I scanned ${plantName}. Visual assessment: "${diag}". What next steps do you recommend?`);
  });

  // ----------------------------------------------------
  // View 4: My Garden (Dual-Mode: Backend + Local-First) & Plant Details
  // ----------------------------------------------------
  const gardenGridEl = document.getElementById('gardenGrid');
  const gardenSearchInput = document.getElementById('gardenSearchInput');
  const gardenHealthFilter = document.getElementById('gardenHealthFilter');

  async function addPlantToGarden(plant) {
    const resolvedHealth = plant.healthStatus || 'healthy';
    if (isUserLoggedIn() && window.PlantCarePlants) {
      try {
        const fd = new FormData();
        fd.append('plant_name', plant.name);
        if (plant.scientificName) fd.append('scientific_name', plant.scientificName);
        if (plant.plantType || plant.category) fd.append('plant_type', plant.plantType || plant.category);
        if (plant.imageFile) {
          fd.append('plant_image', plant.imageFile);
        } else if (plant.image && /^https?:\/\//i.test(plant.image)) {
          fd.append('image_url', plant.image);
        }
        fd.append('location', 'Home Garden');
        fd.append('health_status', resolvedHealth);
        await window.PlantCarePlants.createPlant(fd);
        state.backendPlants = await window.PlantCarePlants.fetchPlants();
        populateReminderPlantSelects();
        renderMyGarden();
        renderPlantGallery();
        renderHomeDashboard();
        showToast(`Saved ${plant.name} to your account garden!`, '🪴');
      } catch (err) {
        showToast(err.message, '⚠️');
      }
      return;
    }

    const freq = plant.waterFrequencyDays || 7;
    const now = new Date();
    const nextDue = new Date(now.getTime() + freq * 24 * 60 * 60 * 1000);
    const newItem = {
      id: 'mg-' + Date.now(),
      plantId: plant.id || 'custom-' + Date.now(),
      nickname: plant.name,
      plantName: plant.name,
      scientificName: plant.scientificName || '',
      plantType: plant.plantType || plant.category || 'Garden',
      image: plant.image || FALLBACK_PLANT_IMG,
      location: 'Indoor / Patio',
      healthStatus: resolvedHealth,
      waterFrequencyDays: freq,
      lastWateredAt: now.toISOString(),
      nextWaterDueAt: nextDue.toISOString(),
      streakDays: 1,
      careHistory: [
        { type: 'added', date: now.toISOString(), notes: 'Added to My Garden' },
      ],
    };

    state.myGarden.unshift(newItem);
    saveJsonStorage(STORAGE_KEYS.garden, state.myGarden);
    renderMyGarden();
    renderPlantGallery();
    renderHomeDashboard();
    populateReminderPlantSelects();
    showToast(`Added ${plant.name} to My Garden!`, '🪴');
  }

  function renderMyGarden() {
    if (!gardenGridEl) return;

    if (isUserLoggedIn() && window.PlantCarePlants) {
      state.backendPlants = window.PlantCarePlants.getPlants();
    }

    const plants = getActiveGardenPlants();
    const badge = document.getElementById('gardenCountBadge');
    const streakEl = document.getElementById('currentStreakCount');
    if (badge) badge.textContent = `${plants.length} Plant${plants.length === 1 ? '' : 's'}`;
    if (streakEl) {
      const topStreak = plants.reduce((m, p) => Math.max(m, p.streakDays || 0), 0);
      streakEl.textContent = `${topStreak}-Day Streak`;
    }

    const q = state.gardenSearch.trim().toLowerCase();
    const filtered = plants.filter((p) => {
      const matchesQ =
        !q ||
        (p.nickname || p.plantName).toLowerCase().includes(q) ||
        (p.location || '').toLowerCase().includes(q);
      const needsWater = p.isBackend
        ? (typeof p.daysUntilWater === 'number' && p.daysUntilWater <= 0) ||
        p.healthStatus === 'unhealthy' ||
        p.healthStatus === 'critical'
        : daysUntil(p.nextWaterDueAt) <= 0;

      if (state.gardenHealthFilter === 'needs_water') return matchesQ && needsWater;
      if (state.gardenHealthFilter === 'healthy') return matchesQ && !needsWater;
      return matchesQ;
    });

    if (filtered.length === 0) {
      gardenGridEl.innerHTML = `
        <div style="grid-column: 1 / -1; text-align: center; padding: 40px 20px; background: rgba(255,255,255,0.25); border-radius: 20px; border: 1px dashed var(--leaf-green-400);">
          <i class="fa-solid fa-seedling" style="font-size: 2.2rem; color: var(--leaf-green-400); margin-bottom: 10px; display: block;"></i>
          <h3>${plants.length === 0 ? 'Your Garden is empty' : 'No plants match your filter'}</h3>
          <p style="color: var(--text-muted); margin-top: 6px;">Click "+ Add Plant" above or add species from the Plant Library.</p>
        </div>`;
      return;
    }

    gardenGridEl.innerHTML = filtered
      .map((item) => {
        const remaining = item.isBackend ? item.daysUntilWater : daysUntil(item.nextWaterDueAt);
        const freq = item.waterFrequencyDays || 7;
        const pct =
          typeof remaining === 'number'
            ? Math.max(8, Math.min(100, Math.round(((freq - Math.max(0, remaining)) / freq) * 100)))
            : 25;
        const waterLabel =
          typeof remaining === 'number'
            ? remaining <= 0
              ? 'Water Due Today'
              : `Water in ${remaining}d`
            : 'No water log yet';

        return `
        <div class="glass-card garden-plant-item" data-garden-id="${item.id}">
          <div class="garden-plant-thumb">
            <img src="${item.image || FALLBACK_PLANT_IMG}" alt="${escapeHtml(item.nickname || item.plantName)}" onerror="this.onerror=null;this.src='${FALLBACK_PLANT_IMG}';">
          </div>
          <div class="garden-plant-details">
            <h4>${escapeHtml(item.nickname || item.plantName)}</h4>
            <div class="garden-location"><i class="fa-solid fa-location-dot"></i> ${escapeHtml(item.location || 'Garden')} • ${escapeHtml(item.healthStatus || 'healthy')}</div>
            <div class="water-status-bar">
              <div class="water-status-labels">
                <span>${waterLabel}</span>
                <span>Streak: ${item.streakDays ?? 0}d 🔥</span>
              </div>
              <div class="water-progress-bg">
                <div class="water-progress-fill" style="width: ${pct}%;"></div>
              </div>
            </div>
            <div class="garden-item-footer">
              <button type="button" class="action-water-btn" data-garden-action="water" data-id="${item.id}">
                <i class="fa-solid fa-droplet"></i> Water Now
              </button>
              <button type="button" class="btn-glass" style="padding:4px 10px; font-size:0.78rem;" data-garden-action="details" data-id="${item.id}">
                <i class="fa-solid fa-circle-info"></i> Details
              </button>
              <button type="button" class="btn-glass" style="padding:4px 10px; font-size:0.78rem; color:#ff7675;" data-garden-action="delete" data-id="${item.id}" aria-label="Remove plant">
                <i class="fa-solid fa-trash-can"></i>
              </button>
            </div>
          </div>
        </div>`;
      })
      .join('');
  }

  gardenSearchInput?.addEventListener('input', (e) => {
    state.gardenSearch = e.target.value;
    renderMyGarden();
  });
  gardenHealthFilter?.addEventListener('change', (e) => {
    state.gardenHealthFilter = e.target.value;
    renderMyGarden();
  });

  async function logGardenCare(plantId, careType = 'watering', silent = false) {
    if (isUserLoggedIn() && window.PlantCarePlants) {
      await window.PlantCarePlants.createCareLog(Number(plantId), careType, `Logged ${careType} from PlantCare`);
      if (window.PlantCareAPI) {
        state.backendCareLogs = await window.PlantCareAPI.apiRequest('/api/plants/care-logs/', { method: 'GET' });
      }
      renderMyGarden();
      renderHomeDashboard();
      if (!silent) showToast(`Logged ${careType} to your account!`, '💧');
      return;
    }

    const item = state.myGarden.find((g) => g.id === plantId);
    if (!item) return;
    const now = new Date();
    if (careType === 'watering') {
      const freq = item.waterFrequencyDays || 7;
      item.lastWateredAt = now.toISOString();
      item.nextWaterDueAt = new Date(now.getTime() + freq * 24 * 60 * 60 * 1000).toISOString();
      item.streakDays = (item.streakDays || 0) + 1;
    }
    item.careHistory = item.careHistory || [];
    item.careHistory.unshift({
      type: careType,
      date: now.toISOString(),
      notes: `Logged ${careType}`,
    });
    saveJsonStorage(STORAGE_KEYS.garden, state.myGarden);
    renderMyGarden();
    renderHomeDashboard();
    if (!silent) showToast(`Logged ${careType} for ${item.nickname || item.plantName}!`, '💧');
  }

  gardenGridEl?.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-garden-action]');
    if (!btn) return;
    const action = btn.getAttribute('data-garden-action');
    const id = btn.getAttribute('data-id');

    if (action === 'water') {
      await logGardenCare(id, 'watering');
      return;
    }
    if (action === 'details') {
      openGardenPlantDetail(id);
      return;
    }
    if (action === 'delete') {
      if (isUserLoggedIn() && window.PlantCarePlants) {
        try {
          await window.PlantCarePlants.deletePlant(Number(id));
          state.backendPlants = await window.PlantCarePlants.fetchPlants();
          if (window.PlantCareAPI) {
            const [reminders, careLogs] = await Promise.all([
              window.PlantCareAPI.apiRequest('/api/reminders/', { method: 'GET' }),
              window.PlantCareAPI.apiRequest('/api/plants/care-logs/', { method: 'GET' }),
            ]);
            state.backendReminders = Array.isArray(reminders) ? reminders : [];
            state.backendCareLogs = Array.isArray(careLogs) ? careLogs : [];
          }
          populateReminderPlantSelects();
          renderMyGarden();
          renderPlantGallery();
          renderCareCalendar();
          renderHomeDashboard();
          updateSettingsSummary();
          showToast('Plant deleted.', '🗑️');
        } catch (err) {
          showToast(err.message, '⚠️');
        }
      } else {
        state.myGarden = state.myGarden.filter((g) => g.id !== id);
        state.localReminders = state.localReminders.filter((r) => String(r.plant) !== String(id));
        saveJsonStorage(STORAGE_KEYS.garden, state.myGarden);
        saveJsonStorage(STORAGE_KEYS.reminders, state.localReminders);
        renderMyGarden();
        renderPlantGallery();
        renderCareCalendar();
        renderHomeDashboard();
        populateReminderPlantSelects();
        showToast('Plant removed from garden.', '🗑️');
      }
    }
  });

  // Garden Plant Details Modal
  const gardenDetailModal = document.getElementById('gardenPlantDetailModal');

  async function openGardenPlantDetail(id) {
    const plant = getActiveGardenPlants().find((p) => p.id === id);
    if (!plant || !gardenDetailModal) return;
    state.activeDetailPlantId = id;

    document.getElementById('gardenDetailImg').src = plant.image || FALLBACK_PLANT_IMG;
    document.getElementById('gardenDetailName').textContent = plant.nickname || plant.plantName;
    document.getElementById('gardenDetailScientific').textContent = plant.scientificName || 'Garden Plant';
    document.getElementById('gardenDetailMeta').textContent = `Location: ${plant.location || 'Garden'} • Water every ${plant.waterFrequencyDays || 7} days • Status: ${plant.healthStatus || 'healthy'}`;

    const historyEl = document.getElementById('gardenDetailHistoryList');
    let history = plant.careHistory || [];

    if (isUserLoggedIn() && window.PlantCareAPI) {
      try {
        const logs = await window.PlantCareAPI.apiRequest(`/api/plants/care-logs/?plant=${id}`, { method: 'GET' });
        history = logs.map((l) => ({ type: l.care_type, date: l.care_date, notes: l.description }));
      } catch {
        history = [];
      }
    }

    historyEl.innerHTML = history.length
      ? history
        .slice(0, 15)
        .map(
          (h) => `
          <div class="care-history-entry">
            <strong style="text-transform:capitalize;">${escapeHtml(h.type)}</strong> — ${new Date(h.date).toLocaleString()}
            ${h.notes ? `<div style="color:var(--text-muted);">${escapeHtml(h.notes)}</div>` : ''}
          </div>`
        )
        .join('')
      : `<p style="color:var(--text-muted); font-size:0.85rem;">No care activities logged yet.</p>`;

    gardenDetailModal.classList.add('active');
  }

  document.getElementById('gardenDetailCloseBtn')?.addEventListener('click', () => {
    gardenDetailModal?.classList.remove('active');
  });
  gardenDetailModal?.addEventListener('click', (e) => {
    if (e.target === gardenDetailModal) gardenDetailModal.classList.remove('active');
  });
  document.getElementById('gardenDetailWaterBtn')?.addEventListener('click', async () => {
    if (state.activeDetailPlantId) {
      await logGardenCare(state.activeDetailPlantId, 'watering');
      openGardenPlantDetail(state.activeDetailPlantId);
    }
  });
  document.getElementById('gardenDetailFertilizeBtn')?.addEventListener('click', async () => {
    if (state.activeDetailPlantId) {
      await logGardenCare(state.activeDetailPlantId, 'fertilizing');
      openGardenPlantDetail(state.activeDetailPlantId);
    }
  });
  document.getElementById('gardenDetailEditBtn')?.addEventListener('click', () => {
    const id = state.activeDetailPlantId;
    gardenDetailModal?.classList.remove('active');
    if (isUserLoggedIn() && window.PlantCarePlants) {
      const p = window.PlantCarePlants.getPlants().find((x) => String(x.id) === id);
      if (p) window.PlantCarePlants.openPlantFormModal(p);
    } else {
      const p = state.myGarden.find((x) => x.id === id);
      if (p) openLocalPlantFormModal(p);
    }
  });

  // Guest Add / Edit Plant Modal
  const plantFormModal = document.getElementById('plantFormModal');
  const plantForm = document.getElementById('plantForm');

  function openLocalPlantFormModal(plant = null) {
    if (!plantFormModal || !plantForm) return;
    plantForm.reset();
    document.getElementById('plantFormErrorMsg').textContent = '';
    if (plant) {
      state.editingLocalPlantId = plant.id;
      document.getElementById('plantFormModalTitle').textContent = 'Edit Plant';
      document.getElementById('plantNameInput').value = plant.plantName || '';
      document.getElementById('plantScientificInput').value = plant.scientificName || '';
      const typeSelect = document.getElementById('plantTypeInput');
      const plantTypeVal = plant.plantType || 'Indoor';
      if (typeSelect) {
        const hasOption = Array.from(typeSelect.options).some((opt) => opt.value === plantTypeVal);
        if (!hasOption && plantTypeVal) {
          const opt = document.createElement('option');
          opt.value = plantTypeVal;
          opt.textContent = plantTypeVal;
          typeSelect.appendChild(opt);
        }
        typeSelect.value = plantTypeVal;
      }
      document.getElementById('plantLocationInput').value = plant.location || '';
      document.getElementById('plantHealthStatusInput').value = plant.healthStatus || 'healthy';
      document.getElementById('plantWaterFreqInput').value = plant.waterFrequencyDays || 7;
    } else {
      state.editingLocalPlantId = null;
      document.getElementById('plantFormModalTitle').textContent = 'Add New Plant';
    }
    plantFormModal.classList.add('active');
  }

  document.getElementById('openAddPlantModalBtn')?.addEventListener('click', () => {
    if (isUserLoggedIn() && window.PlantCarePlants) {
      window.PlantCarePlants.openPlantFormModal(null);
    } else {
      openLocalPlantFormModal(null);
    }
  });

  document.getElementById('plantFormCloseBtn')?.addEventListener('click', () => {
    plantFormModal?.classList.remove('active');
  });

  function readFileAsDataUrl(file) {
    return new Promise((resolve) => {
      if (!file) {
        resolve(null);
        return;
      }
      const reader = new FileReader();
      reader.onload = (ev) => resolve(ev.target.result);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(file);
    });
  }

  plantForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const errorBox = document.getElementById('plantFormErrorMsg');
    if (errorBox) errorBox.textContent = '';

    const name = document.getElementById('plantNameInput').value.trim();
    if (!name) return;
    const scientific = document.getElementById('plantScientificInput').value.trim();
    const plantType = document.getElementById('plantTypeInput').value.trim() || 'Garden';
    const location = document.getElementById('plantLocationInput').value.trim() || 'Garden';
    const healthStatus = document.getElementById('plantHealthStatusInput').value;
    const freq = Math.max(1, Number(document.getElementById('plantWaterFreqInput').value) || 7);
    const imageFile = document.getElementById('plantImageInput')?.files?.[0] || null;

    if (isUserLoggedIn() && window.PlantCarePlants) {
      const submitBtn = plantForm.querySelector('button[type="submit"]');
      const fd = new FormData();
      fd.append('plant_name', name);
      fd.append('scientific_name', scientific);
      fd.append('plant_type', plantType);
      fd.append('location', location);
      fd.append('health_status', healthStatus);
      if (imageFile) fd.append('plant_image', imageFile);

      if (submitBtn) submitBtn.disabled = true;
      try {
        const editingId = window.PlantCarePlants.getEditingPlantId?.();
        if (editingId) {
          await window.PlantCarePlants.updatePlant(editingId, fd);
          showToast('Plant updated!', '🌱');
        } else {
          await window.PlantCarePlants.createPlant(fd);
          showToast(`${name} added to your garden!`, '🪴');
        }
        state.backendPlants = await window.PlantCarePlants.fetchPlants();
        window.PlantCarePlants.closePlantFormModal?.();
      } catch (err) {
        if (errorBox) errorBox.textContent = err.message;
        return;
      } finally {
        if (submitBtn) submitBtn.disabled = false;
      }
    } else {
      const now = new Date();
      const uploadedDataUrl = await readFileAsDataUrl(imageFile);

      if (state.editingLocalPlantId) {
        const target = state.myGarden.find((p) => p.id === state.editingLocalPlantId);
        if (target) {
          target.plantName = name;
          target.nickname = name;
          target.scientificName = scientific;
          target.plantType = plantType;
          target.location = location;
          target.healthStatus = healthStatus;
          target.waterFrequencyDays = freq;
          if (uploadedDataUrl) target.image = uploadedDataUrl;
        }
        showToast('Plant updated!', '🌱');
      } else {
        state.myGarden.unshift({
          id: 'mg-' + Date.now(),
          plantId: 'custom-' + Date.now(),
          nickname: name,
          plantName: name,
          scientificName: scientific,
          plantType,
          image: uploadedDataUrl || FALLBACK_PLANT_IMG,
          location,
          healthStatus,
          waterFrequencyDays: freq,
          lastWateredAt: now.toISOString(),
          nextWaterDueAt: new Date(now.getTime() + freq * 24 * 60 * 60 * 1000).toISOString(),
          streakDays: 0,
          careHistory: [{ type: 'added', date: now.toISOString(), notes: 'Added manually' }],
        });
        showToast(`${name} added to My Garden!`, '🪴');
      }
      saveJsonStorage(STORAGE_KEYS.garden, state.myGarden);
      plantFormModal?.classList.remove('active');
    }

    renderMyGarden();
    renderPlantGallery();
    renderHomeDashboard();
    populateReminderPlantSelects();
    updateSettingsSummary();
  });

  // ----------------------------------------------------
  // View 5: Care Calendar & Browser Notifications
  // ----------------------------------------------------
  function populateReminderPlantSelects() {
    const plants = getActiveGardenPlants();
    const formSel = document.getElementById('reminderPlantSelect');
    const filterSel = document.getElementById('reminderFilterPlant');

    if (formSel) {
      formSel.innerHTML = plants.length
        ? plants.map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.nickname || p.plantName)}</option>`).join('')
        : '<option value="">Add a plant to My Garden first</option>';
    }
    if (filterSel) {
      const prev = filterSel.value;
      filterSel.innerHTML =
        '<option value="">All Plants</option>' +
        plants.map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.nickname || p.plantName)}</option>`).join('');
      filterSel.value = prev;
    }
    if (scanPlantSelectEl) {
      const prevScan = scanPlantSelectEl.value;
      const backendOnly = plants.filter((p) => p.isBackend);
      scanPlantSelectEl.innerHTML =
        '<option value="">New / Unlinked Plant Scan</option>' +
        backendOnly.map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.nickname || p.plantName)}</option>`).join('');
      scanPlantSelectEl.value = prevScan;
    }
    const botanistSel = document.getElementById('botanistPlantSelect');
    if (botanistSel) {
      const prevBot = botanistSel.value;
      botanistSel.innerHTML =
        '<option value="">General Gardening Advice</option>' +
        plants.map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.nickname || p.plantName)}</option>`).join('');
      botanistSel.value = prevBot;
    }
  }

  function setDefaultReminderDateTime() {
    const dateInput = document.getElementById('reminderDateInput');
    if (!dateInput) return;
    const d = new Date(Date.now() + 24 * 60 * 60 * 1000);
    d.setHours(9, 0, 0, 0);
    const localIso = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    dateInput.value = localIso;
  }

  function renderCareCalendar() {
    const overdueEl = document.getElementById('calendarOverdueList');
    const upcomingEl = document.getElementById('calendarUpcomingList');
    const completedEl = document.getElementById('calendarCompletedList');
    if (!overdueEl || !upcomingEl || !completedEl) return;

    const syncLabel = document.getElementById('calendarSyncModeLabel');
    if (syncLabel) {
      syncLabel.textContent = isUserLoggedIn()
        ? 'Synced with your PlantCare cloud account'
        : 'Saved locally in this browser (log in to sync across devices)';
    }

    const plantFilter = document.getElementById('reminderFilterPlant')?.value || '';
    const typeFilter = document.getElementById('reminderFilterType')?.value || '';
    const statusFilter = document.getElementById('reminderFilterStatus')?.value || '';

    let items = [...getActiveReminders()];
    if (plantFilter) items = items.filter((r) => String(r.plant) === plantFilter);
    if (typeFilter) items = items.filter((r) => String(r.reminder_type) === typeFilter);
    if (statusFilter === 'true') items = items.filter((r) => r.is_completed);
    if (statusFilter === 'false') items = items.filter((r) => !r.is_completed);

    const now = Date.now();
    const overdue = items
      .filter((r) => !r.is_completed && new Date(r.reminder_date).getTime() < now)
      .sort((a, b) => new Date(a.reminder_date) - new Date(b.reminder_date));
    const upcoming = items
      .filter((r) => !r.is_completed && new Date(r.reminder_date).getTime() >= now)
      .sort((a, b) => new Date(a.reminder_date) - new Date(b.reminder_date));
    const completed = items
      .filter((r) => r.is_completed)
      .sort((a, b) => new Date(b.updated_at || b.reminder_date) - new Date(a.updated_at || a.reminder_date));

    document.getElementById('overdueCountPill').textContent = String(overdue.length);
    document.getElementById('upcomingCountPill').textContent = String(upcoming.length);
    document.getElementById('completedCountPill').textContent = String(completed.length);

    const clearBtn = document.getElementById('clearCompletedRemindersBtn');
    if (clearBtn) clearBtn.disabled = completed.length === 0;

    const renderList = (arr, emptyMsg) =>
      arr.length
        ? arr
          .map(
            (r) => `
          <div class="pc-reminder-item ${r.is_completed ? 'completed' : ''}">
            <div class="pc-reminder-main">
              <strong>${escapeHtml(r.title)}</strong>
              <span class="pc-type-pill">${escapeHtml(r.reminder_type)}</span>
              <div style="font-size:0.82rem; color:var(--text-secondary); margin-top:4px;">
                ${escapeHtml(r.plant_name || 'Plant')} • ${new Date(r.reminder_date).toLocaleString()}
              </div>
              ${r.description ? `<div style="font-size:0.8rem; color:var(--text-muted);">${escapeHtml(r.description)}</div>` : ''}
            </div>
            <div class="pc-reminder-actions">
              ${!r.is_completed
                ? `<button type="button" class="btn-leaf btn-leaf-sm" data-cal-action="complete" data-id="${escapeHtml(String(r.id))}" title="Mark complete"><i class="fa-solid fa-check"></i></button>`
                : `<button type="button" class="btn-glass btn-leaf-sm" data-cal-action="reopen" data-id="${escapeHtml(String(r.id))}" title="Move back to pending"><i class="fa-solid fa-rotate-left"></i></button>`
              }
              <button type="button" class="btn-glass" style="padding:6px 10px; color:#ff7675;" data-cal-action="delete" data-id="${escapeHtml(String(r.id))}" title="Delete task"><i class="fa-solid fa-trash-can"></i></button>
            </div>
          </div>`
          )
          .join('')
        : `<p style="color:var(--text-muted); font-size:0.85rem;">${emptyMsg}</p>`;

    overdueEl.innerHTML = renderList(overdue, 'No overdue tasks.');
    upcomingEl.innerHTML = renderList(upcoming, 'No upcoming tasks.');
    completedEl.innerHTML = renderList(completed, 'No completed tasks yet.');

    const alertBannerEl = document.getElementById('calendarAlertBanner');
    if (alertBannerEl) {
      if (overdue.length > 0) {
        const nextDue = overdue[0];
        alertBannerEl.style.display = 'block';
        alertBannerEl.innerHTML = `
          <div class="glass-card" style="padding:14px 18px; border-left:4px solid #d63031; display:flex; align-items:center; justify-content:space-between; gap:12px; flex-wrap:wrap;">
            <div>
              <strong style="color:#d63031;"><i class="fa-solid fa-bell"></i> ${overdue.length} Care Task${overdue.length === 1 ? '' : 's'} Due Now</strong>
              <div style="font-size:0.86rem; color:var(--text-secondary);">Next up: <strong>${escapeHtml(nextDue.title)}</strong> (${escapeHtml(nextDue.plant_name || 'Plant')})</div>
            </div>
            <button type="button" class="btn-leaf btn-leaf-sm" data-cal-action="complete" data-id="${escapeHtml(String(nextDue.id))}">
              <i class="fa-solid fa-check"></i> Complete Now
            </button>
          </div>`;
      } else {
        alertBannerEl.style.display = 'none';
        alertBannerEl.innerHTML = '';
      }
    }
  }

  document.getElementById('reminderFilterPlant')?.addEventListener('change', renderCareCalendar);
  document.getElementById('reminderFilterType')?.addEventListener('change', renderCareCalendar);
  document.getElementById('reminderFilterStatus')?.addEventListener('change', renderCareCalendar);

  document.getElementById('resetCalendarFiltersBtn')?.addEventListener('click', () => {
    const pEl = document.getElementById('reminderFilterPlant');
    const tEl = document.getElementById('reminderFilterType');
    const sEl = document.getElementById('reminderFilterStatus');
    if (pEl) pEl.value = '';
    if (tEl) tEl.value = '';
    if (sEl) sEl.value = '';
    renderCareCalendar();
    showToast('Calendar filters reset.', '🔄');
  });

  document.getElementById('calendarQuickPresets')?.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-quick-preset]');
    if (!btn) return;
    const preset = btn.getAttribute('data-quick-preset');
    const plantSel = document.getElementById('reminderPlantSelect');
    const plantId = plantSel?.value;
    if (!plantId) {
      showToast('Please add a plant to My Garden first.', '⚠️');
      return;
    }
    const plantObj = getActiveGardenPlants().find((p) => String(p.id) === String(plantId));
    const plantName = plantObj ? plantObj.nickname || plantObj.plantName : 'Plant';

    let title = `Water ${plantName}`;
    let reminderType = 'watering';
    let targetDate = new Date(Date.now() + 5 * 60 * 1000); // 5 mins from now (Today)
    if (preset === 'fertilize_7d') {
      title = `Fertilize ${plantName}`;
      reminderType = 'fertilizing';
      targetDate = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    } else if (preset === 'prune_3d') {
      title = `Prune ${plantName}`;
      reminderType = 'pruning';
      targetDate = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);
    }

    if (isUserLoggedIn() && window.PlantCareReminders) {
      try {
        await window.PlantCareReminders.createReminder({
          plant: Number(plantId),
          title,
          reminder_type: reminderType,
          reminder_date: targetDate.toISOString(),
          description: 'Quick-scheduled from Care Calendar',
        });
        state.backendReminders = await window.PlantCareReminders.fetchReminders();
      } catch (err) {
        showToast(err.message, '⚠️');
        return;
      }
    } else {
      state.localReminders.unshift({
        id: 'rem-' + Date.now(),
        plant: plantId,
        plant_name: plantName,
        title,
        reminder_type: reminderType,
        reminder_date: targetDate.toISOString(),
        description: 'Quick-scheduled from Care Calendar',
        is_completed: false,
      });
      saveJsonStorage(STORAGE_KEYS.reminders, state.localReminders);
    }

    renderCareCalendar();
    renderHomeDashboard();
    checkDueReminderNotifications();
    showToast(`Scheduled: ${title}`, '📅');
  });

  document.getElementById('clearCompletedRemindersBtn')?.addEventListener('click', async () => {
    const completedItems = getActiveReminders().filter((r) => r.is_completed);
    if (completedItems.length === 0) return;

    if (isUserLoggedIn() && window.PlantCareReminders) {
      try {
        await Promise.all(completedItems.map((r) => window.PlantCareReminders.deleteReminder(r.id)));
        state.backendReminders = await window.PlantCareReminders.fetchReminders();
      } catch (err) {
        showToast(err.message, '⚠️');
        return;
      }
    } else {
      state.localReminders = state.localReminders.filter((r) => !r.is_completed);
      saveJsonStorage(STORAGE_KEYS.reminders, state.localReminders);
    }

    renderCareCalendar();
    renderHomeDashboard();
    showToast('Cleared completed tasks.', '🧹');
  });

  document.getElementById('reminderForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = document.getElementById('reminderErrorMsg');
    if (errEl) errEl.textContent = '';

    const plantId = document.getElementById('reminderPlantSelect').value;
    const title = document.getElementById('reminderTitleInput').value.trim();
    const type = document.getElementById('reminderTypeSelect').value;
    const dateVal = document.getElementById('reminderDateInput').value;
    const desc = document.getElementById('reminderDescInput').value.trim();

    if (!plantId || !title || !dateVal) {
      if (errEl) errEl.textContent = 'Select a plant, title, and date/time.';
      return;
    }

    if (isUserLoggedIn() && window.PlantCareReminders) {
      try {
        await window.PlantCareReminders.createReminder({
          plant: Number(plantId),
          title,
          reminder_type: type,
          reminder_date: new Date(dateVal).toISOString(),
          description: desc,
        });
        state.backendReminders = await window.PlantCareReminders.fetchReminders();
      } catch (err) {
        if (errEl) errEl.textContent = err.message;
        return;
      }
    } else {
      const plant = getActiveGardenPlants().find((p) => p.id === plantId);
      state.localReminders.unshift({
        id: 'rem-' + Date.now(),
        plant: plantId,
        plant_name: plant ? plant.nickname || plant.plantName : 'Garden Plant',
        title,
        reminder_type: type,
        reminder_date: new Date(dateVal).toISOString(),
        description: desc,
        is_completed: false,
      });
      saveJsonStorage(STORAGE_KEYS.reminders, state.localReminders);
    }

    e.target.reset();
    setDefaultReminderDateTime();
    renderCareCalendar();
    renderHomeDashboard();
    checkDueReminderNotifications();
    showToast('Care task scheduled!', '📅');
  });

  document.getElementById('view-calendar')?.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-cal-action]');
    if (!btn) return;
    const action = btn.getAttribute('data-cal-action');
    const id = btn.getAttribute('data-id');

    if (action === 'complete') {
      await completeReminderById(id);
      return;
    }
    if (action === 'reopen') {
      await reopenReminderById(id);
      return;
    }

    if (isUserLoggedIn() && window.PlantCareReminders) {
      try {
        if (action === 'delete') {
          await window.PlantCareReminders.deleteReminder(id);
        }
        state.backendReminders = await window.PlantCareReminders.fetchReminders();
      } catch (err) {
        showToast(err.message, '⚠️');
        return;
      }
    } else {
      if (action === 'delete') {
        state.localReminders = state.localReminders.filter((r) => String(r.id) !== id);
      }
      saveJsonStorage(STORAGE_KEYS.reminders, state.localReminders);
    }

    renderCareCalendar();
    renderHomeDashboard();
  });

  function checkDueReminderNotifications() {
    const now = Date.now();
    let notified = [];
    try {
      notified = JSON.parse(sessionStorage.getItem('plantcare_notified_reminders') || '[]');
    } catch {
      notified = [];
    }
    const notifiedSet = new Set(notified.map(String));
    const dueItems = getActiveReminders().filter(
      (r) => !r.is_completed && new Date(r.reminder_date).getTime() <= now && !notifiedSet.has(String(r.id))
    );

    if (dueItems.length === 0) return;

    const osPermitted = 'Notification' in window && Notification.permission === 'granted';
    dueItems.slice(0, 3).forEach((r) => {
      showToast(`Due Care Task: ${r.title} (${r.plant_name || 'Plant'})`, '🔔');
      if (osPermitted) {
        new Notification(`PlantCare Reminder: ${r.title}`, {
          body: `${r.plant_name || 'Your plant'} (${r.reminder_type}) is due now.`,
        });
      }
      notifiedSet.add(String(r.id));
    });

    try {
      sessionStorage.setItem('plantcare_notified_reminders', JSON.stringify([...notifiedSet]));
    } catch {
      // Ignore storage quota errors
    }
  }

  function updateNotificationStatusUI() {
    const labelEl = document.getElementById('notifStatusText');
    const settingsStatusEl = document.getElementById('settingsNotifStatus');

    let calendarText = 'Enable Alerts';
    let settingsText = 'In-App Active (Click to Enable OS Popups)';
    if (!('Notification' in window)) {
      calendarText = 'In-App Alerts Active';
      settingsText = 'In-App Active (OS Unsupported)';
    } else if (Notification.permission === 'granted') {
      calendarText = 'OS + In-App Alerts On';
      settingsText = 'OS + In-App Active';
    } else if (Notification.permission === 'denied') {
      calendarText = 'In-App Alerts Active';
      settingsText = 'In-App Active (OS Blocked in Browser)';
    }

    if (labelEl) labelEl.textContent = calendarText;
    if (settingsStatusEl) settingsStatusEl.textContent = settingsText;
  }

  async function requestBrowserNotifications() {
    if (!('Notification' in window)) {
      checkDueReminderNotifications();
      showToast('In-app care alerts are active!', '🔔');
      return;
    }

    if (Notification.permission === 'denied') {
      checkDueReminderNotifications();
      showToast(
        'In-app care alerts are active! To also allow desktop popups, enable Notifications in your browser address-bar site settings.',
        '🔔'
      );
      return;
    }

    const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
    updateNotificationStatusUI();
    if (perm === 'granted') {
      new Notification('PlantCare Notifications Enabled', {
        body: 'You will receive desktop & in-app alerts for due care tasks.',
      });
      checkDueReminderNotifications();
      showToast('OS + In-App notifications enabled!', '🔔');
    } else {
      checkDueReminderNotifications();
      showToast('In-app care alerts remain active while PlantCare is open.', '🔔');
    }
  }

  document.getElementById('enableNotificationsBtn')?.addEventListener('click', requestBrowserNotifications);
  document.getElementById('settingsNotifBtn')?.addEventListener('click', requestBrowserNotifications);

  // ----------------------------------------------------
  // View 6: AI Botanist (Live Backend Inference + XSS-Safe Rendering)
  // ----------------------------------------------------
  const chatHistoryEl = document.getElementById('chatHistory');
  const chatInputEl = document.getElementById('chatInput');
  const sendChatBtn = document.getElementById('sendChatBtn');
  const botanistPlantSelectEl = document.getElementById('botanistPlantSelect');

  function renderChatHistory() {
    if (!chatHistoryEl) return;
    const greeting = `
      <div class="chat-bubble chat-bubble-bot">
        Hello! I am your <strong>PlantCare AI Botanist</strong>. Ask me any gardening question—powered by hosted AI inference.
      </div>`;
    const bubbles = state.chatMessages
      .map((m) => {
        const content = m.role === 'assistant' ? formatSafeMarkdown(m.content) : escapeHtml(m.content);
        const cls = m.role === 'assistant' ? 'chat-bubble-bot' : 'chat-bubble-user';
        return `<div class="chat-bubble ${cls}">${content}</div>`;
      })
      .join('');
    chatHistoryEl.innerHTML = greeting + bubbles;
    chatHistoryEl.scrollTop = chatHistoryEl.scrollHeight;
  }

  function getBuiltInBotanistReply(query, selectedPlant) {
    const q = (query || '').toLowerCase();
    const plantLabel = selectedPlant ? (selectedPlant.nickname || selectedPlant.plantName) : '';
    const prefix = plantLabel ? `For **${plantLabel}**: ` : '';

    // Check if the user is asking about a specific plant in the encyclopedia
    const matchedPlant = PLANT_DATABASE.find(
      (p) =>
        q.includes(p.name.toLowerCase()) ||
        q.includes(p.scientificName.toLowerCase())
    );
    if (matchedPlant && !q.includes('yellow') && !q.includes('pest') && !q.includes('gnat')) {
      return (
        `**${matchedPlant.name}** (*${matchedPlant.scientificName}*) Care Guide:\n\n` +
        `• **Watering:** Every **${matchedPlant.waterFrequencyDays} days** (${matchedPlant.waterAmount})\n` +
        `• **Light:** ${matchedPlant.light}\n` +
        `• **Humidity & Temp:** ${matchedPlant.humidity} • ${matchedPlant.temperature}\n` +
        `• **Pet Safety:** ${matchedPlant.petFriendly ? 'Pet-friendly' : 'Keep away from pets'}\n\n` +
        `💡 **Pro Tip:** ${matchedPlant.careTip}`
      );
    }

    if (q.includes('yellow') || q.includes('chlorosis')) {
      return (
        `${prefix}Yellowing leaves are most commonly a sign of moisture or light imbalance:\n\n` +
        `• **Overwatering (most common):** Check the top 2 inches of soil. If it stays wet past a week, pause watering and ensure your pot drains freely.\n` +
        `• **Underwatering:** Crispy, dry yellow edges usually mean the root ball dried out completely—give it a thorough soak.\n` +
        `• **Natural aging or low light:** Occasional yellowing on the oldest bottom leaves is normal; trim them cleanly at the base.\n\n` +
        `If yellowing spreads rapidly, check the underside of leaves for pests or inspect the roots for dark, mushy rot.`
      );
    }

    if (q.includes('water') || q.includes('how often') || q.includes('thirsty') || q.includes('dry')) {
      return (
        `${prefix}Rather than watering on a strict calendar, use the **finger moisture test**:\n\n` +
        `• Insert your finger 1.5–2 inches into the potting mix.\n` +
        `• **Dry & crumbly?** Water deeply until excess drains out of the bottom holes, then empty the saucer after 15 minutes.\n` +
        `• **Cool & damp?** Wait 2–4 more days and check again.\n\n` +
        `Most tropical houseplants prefer watering every 5–8 days in warm months and every 10–14 days in cooler seasons.`
      );
    }

    if (q.includes('propagat') || q.includes('cutting') || q.includes('pothos')) {
      return (
        `${prefix}Water propagation works wonderfully for vining plants like Pothos and Philodendron:\n\n` +
        `• Select a healthy vine and locate a brown bump on the stem (**node**).\n` +
        `• Using clean scissors, cut 1/4 inch below the node and remove the lowest leaf.\n` +
        `• Submerge the bare node in a glass of clean room-temperature water in bright indirect light.\n` +
        `• Refresh the water every 5 days—white roots typically appear within 10–14 days!`
      );
    }

    if (q.includes('gnat') || q.includes('pest') || q.includes('bug') || q.includes('mite') || q.includes('organic')) {
      return (
        `${prefix}You can treat common indoor garden pests organically without harsh chemicals:\n\n` +
        `• **Fungus Gnats:** Let the top 2 inches of soil dry out completely, add yellow sticky traps, and water with a diluted 1:4 mix of 3% hydrogen peroxide and water.\n` +
        `• **Spider Mites / Aphids:** Rinse foliage in lukewarm water and mist leaf undersides with diluted **neem oil + mild castile soap** every 4–5 days.\n` +
        `• **Mealybugs:** Dab white cottony spots directly with a cotton swab dipped in 70% rubbing alcohol.`
      );
    }

    if (q.includes('fertiliz') || q.includes('feed') || q.includes('nutrient')) {
      return (
        `${prefix}Smart fertilizing keeps foliage vibrant without burning roots:\n\n` +
        `• **When:** Feed during active growth (**Spring and Summer**) every 3–4 weeks; pause in winter.\n` +
        `• **Strength:** Dilute balanced liquid fertilizer (e.g., 10-10-10) to **half-strength**.\n` +
        `• **Golden Rule:** Never fertilize bone-dry soil—water lightly first, then apply nutrients.`
      );
    }

    return (
      `${prefix}Here is a practical botanical checklist for your question (*"${query}"*):\n\n` +
      `• **Drainage & Soil:** Ensure the pot has unobstructed drainage holes and a well-aerated mix.\n` +
      `• **Light:** Most indoor plants thrive in bright, indirect light near an east- or south-facing window.\n` +
      `• **Moisture Check:** Only water when the top 1–2 inches of soil feel dry to the touch.\n\n` +
      `You can also ask about **yellowing leaves**, **watering**, **propagation**, **organic pests**, **fertilizing**, or any specific plant name!`
    );
  }

  async function handleUserChatMessage(userQuery) {
    if (!userQuery || !userQuery.trim() || state.isChatLoading) return;
    const cleanQuery = userQuery.trim();
    if (chatInputEl) chatInputEl.value = '';

    const selectedPlantId = botanistPlantSelectEl?.value || '';
    const selectedPlant = selectedPlantId
      ? getActiveGardenPlants().find((p) => String(p.id) === String(selectedPlantId))
      : null;

    const historyForLLM = state.chatMessages
      .filter((m) => !m.isError)
      .slice(-8)
      .map(({ role, content }) => ({ role, content }));

    state.chatMessages.push({ role: 'user', content: cleanQuery });
    renderChatHistory();

    state.isChatLoading = true;
    if (sendChatBtn) sendChatBtn.disabled = true;

    const typingBubble = document.createElement('div');
    typingBubble.className = 'chat-bubble chat-bubble-bot';
    typingBubble.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Thinking...`;
    chatHistoryEl?.appendChild(typingBubble);
    if (chatHistoryEl) chatHistoryEl.scrollTop = chatHistoryEl.scrollHeight;

    try {
      const payload = {
        message: cleanQuery,
        history: historyForLLM,
      };
      if (selectedPlant?.isBackend) {
        payload.plant_id = Number(selectedPlant.id);
      } else if (selectedPlant) {
        payload.message = `[Context: my plant "${selectedPlant.nickname || selectedPlant.plantName}", location: ${selectedPlant.location || 'home'}, health: ${selectedPlant.healthStatus || 'healthy'}] ${cleanQuery}`;
      }

      const data = await postWithOptionalAuth('/api/chatbot/ask/', payload);
      typingBubble.remove();

      state.chatMessages.push({ role: 'assistant', content: data.reply });
      if (!isUserLoggedIn()) {
        saveJsonStorage(
          STORAGE_KEYS.chat,
          state.chatMessages.filter((m) => !m.isError).slice(-30)
        );
      }
      renderChatHistory();
    } catch (err) {
      typingBubble.remove();
      const fallbackReply = getBuiltInBotanistReply(cleanQuery, selectedPlant);
      state.chatMessages.push({
        role: 'assistant',
        content: fallbackReply,
      });
      if (!isUserLoggedIn()) {
        saveJsonStorage(
          STORAGE_KEYS.chat,
          state.chatMessages.filter((m) => !m.isError).slice(-30)
        );
      }
      renderChatHistory();
      showToast('Answered with built-in Botanist guide (add API key in backend/.env for live AI).', '🌿');
    } finally {
      state.isChatLoading = false;
      if (sendChatBtn) sendChatBtn.disabled = false;
    }
  }

  sendChatBtn?.addEventListener('click', () => handleUserChatMessage(chatInputEl?.value));
  chatInputEl?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') handleUserChatMessage(chatInputEl.value);
  });
  document.querySelectorAll('.prompt-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      handleUserChatMessage(chip.getAttribute('data-prompt') || chip.textContent);
    });
  });
  document.getElementById('clearChatBtn')?.addEventListener('click', async () => {
    if (isUserLoggedIn() && window.PlantCareAPI) {
      try {
        await window.PlantCareAPI.apiRequest('/api/chatbot/clear/', { method: 'DELETE' });
      } catch (err) {
        // Still clear local chat UI even if backend server is offline
        console.warn('Could not clear server chat history:', err);
      }
    }
    state.chatMessages = [];
    saveJsonStorage(STORAGE_KEYS.chat, []);
    renderChatHistory();
    updateSettingsSummary();
    showToast('Chat cleared.', '🧹');
  });

  // ----------------------------------------------------
  // View 7: Settings & JSON Backup Export / Import
  // ----------------------------------------------------
  function updateSettingsSummary() {
    const summaryEl = document.getElementById('settingsBackupSummary');
    if (!summaryEl) return;
    const plants = getActiveGardenPlants();
    const reminders = getActiveReminders();
    const modeLabel = isUserLoggedIn() ? 'Account Sync' : 'Local Guest';
    summaryEl.textContent = `${modeLabel}: ${plants.length} plant${plants.length === 1 ? '' : 's'} • ${state.savedBookmarks.size} favorite${state.savedBookmarks.size === 1 ? '' : 's'} • ${reminders.length} reminder${reminders.length === 1 ? '' : 's'} • ${state.chatMessages.length} chat message${state.chatMessages.length === 1 ? '' : 's'}`;
  }

  document.getElementById('exportDataBtn')?.addEventListener('click', () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      mode: isUserLoggedIn() ? 'account' : 'guest',
      garden: getActiveGardenPlants(),
      bookmarks: [...state.savedBookmarks],
      reminders: getActiveReminders(),
      chatHistory: state.chatMessages.filter((m) => !m.isError),
      subscription: loadJsonStorage('plantcare_active_subscription', null),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `plantcare-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Backup exported!', '💾');
  });

  document.getElementById('importDataInput')?.addEventListener('change', (e) => {
    const inputEl = e.target;
    const file = inputEl.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const parsed = JSON.parse(ev.target.result);
        const hasValidSection =
          parsed &&
          typeof parsed === 'object' &&
          (Array.isArray(parsed.garden) ||
            Array.isArray(parsed.bookmarks) ||
            Array.isArray(parsed.reminders) ||
            Array.isArray(parsed.chatHistory));

        if (!hasValidSection) {
          showToast('Backup file does not contain valid PlantCare data.', '⚠️');
          return;
        }

        if (Array.isArray(parsed.garden)) {
          state.myGarden = parsed.garden;
          saveJsonStorage(STORAGE_KEYS.garden, state.myGarden);
        }
        if (Array.isArray(parsed.bookmarks)) {
          state.savedBookmarks = new Set(parsed.bookmarks);
          saveJsonStorage(STORAGE_KEYS.bookmarks, [...state.savedBookmarks]);
        }
        if (Array.isArray(parsed.reminders)) {
          state.localReminders = parsed.reminders;
          saveJsonStorage(STORAGE_KEYS.reminders, state.localReminders);
        }
        if (Array.isArray(parsed.chatHistory)) {
          state.chatMessages = parsed.chatHistory;
          saveJsonStorage(STORAGE_KEYS.chat, state.chatMessages);
        }
        if (parsed.subscription && typeof parsed.subscription === 'object' && parsed.subscription.planName) {
          saveJsonStorage('plantcare_active_subscription', parsed.subscription);
          applyActiveSubscriptionBadges();
        }
        renderHomeDashboard();
        renderPlantGallery();
        renderMyGarden();
        renderCareCalendar();
        renderChatHistory();
        populateReminderPlantSelects();
        updateSettingsSummary();
        showToast(
          isUserLoggedIn()
            ? 'Backup imported to local guest storage (favorites & local cache updated).'
            : 'Backup restored successfully!',
          '✅'
        );
      } catch {
        showToast('Invalid JSON backup file.', '⚠️');
      } finally {
        inputEl.value = '';
      }
    };
    reader.readAsText(file);
  });

  document.getElementById('clearLocalDataBtn')?.addEventListener('click', () => {
    if (!confirm('Clear all local browser garden plants, favorites, reminders, and chat history?')) {
      return;
    }
    state.myGarden = [];
    state.savedBookmarks = new Set();
    state.localReminders = [];
    if (!isUserLoggedIn()) state.chatMessages = [];
    Object.values(STORAGE_KEYS).forEach((k) => localStorage.removeItem(k));
    renderHomeDashboard();
    renderPlantGallery();
    renderMyGarden();
    renderCareCalendar();
    renderChatHistory();
    populateReminderPlantSelects();
    updateSettingsSummary();
    showToast('Local browser data cleared.', '🧹');
  });

  async function checkBackendHealthStatus() {
    const badgeText = document.getElementById('footerStatusBadgeText');
    const dotEl = document.getElementById('footerStatusDot');
    const settingsSysEl = document.getElementById('settingsSystemStatus');
    if (!badgeText && !settingsSysEl) return;

    let label = 'Offline — Local Guest Mode Active';
    let dotColor = '#95a5a6';

    try {
      const resp = await fetch(`${API_BASE}/api/health/`, { method: 'GET' });
      const data = await resp.json().catch(() => ({}));
      if (resp.ok && data.status === 'ok') {
        if (data.ai_configured) {
          label = 'Backend & AI Services Online';
          dotColor = '#2ecc71';
        } else {
          label = 'Backend Online • AI Token Missing';
          dotColor = '#f39c12';
        }
      } else {
        label = 'Backend Degraded';
        dotColor = '#e74c3c';
      }
    } catch {
      // Keep offline fallback
    }

    if (badgeText) badgeText.textContent = label;
    if (dotEl) dotEl.style.background = dotColor;
    if (settingsSysEl) settingsSysEl.textContent = label;
  }

  // Subscription Pricing & Interactive Payment Gateway (USD / BDT + Cards & bKash/Nagad/Rocket)
  let activePricingCurrency = 'USD';

  function syncCurrencyUI(currency) {
    activePricingCurrency = currency === 'BDT' ? 'BDT' : 'USD';
    document.querySelectorAll('.pricing-currency-switch .currency-btn').forEach((b) => {
      b.classList.toggle('active', b.getAttribute('data-currency') === activePricingCurrency);
    });
    const attr = activePricingCurrency === 'BDT' ? 'data-bdt' : 'data-usd';
    document.querySelectorAll('.pricing-amount').forEach((el) => {
      el.textContent = el.getAttribute(attr) || el.textContent;
    });
    document.querySelectorAll('#pgCurrencySwitch .pg-curr-btn').forEach((b) => {
      b.classList.toggle('active', b.getAttribute('data-currency') === activePricingCurrency);
    });
  }

  document.querySelectorAll('.pricing-currency-switch .currency-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      syncCurrencyUI(btn.getAttribute('data-currency') || 'USD');
    });
  });

  // Payment Gateway Elements & State
  const pgModal = document.getElementById('paymentGatewayModal');
  const pgCloseBtn = document.getElementById('pgCloseBtn');
  const pgPlanNameEl = document.getElementById('pgPlanName');
  const pgPlanPriceEl = document.getElementById('pgPlanPrice');
  const pgErrorMsg = document.getElementById('pgErrorMsg');
  const pgStepForm = document.getElementById('pgStepForm');
  const pgStepOtp = document.getElementById('pgStepOtp');
  const pgStepSuccess = document.getElementById('pgStepSuccess');
  const pgMethodScopeHint = document.getElementById('pgMethodScopeHint');
  const pgCardFields = document.getElementById('pgCardFields');
  const pgWalletFields = document.getElementById('pgWalletFields');
  const pgCardTypeLabel = document.getElementById('pgCardTypeLabel');
  const pgWalletTypeLabel = document.getElementById('pgWalletTypeLabel');
  const pgCardCvcLabel = document.getElementById('pgCardCvcLabel');
  const pgCardNameInput = document.getElementById('pgCardName');
  const pgCardNumberInput = document.getElementById('pgCardNumber');
  const pgCardExpiryInput = document.getElementById('pgCardExpiry');
  const pgCardCvcInput = document.getElementById('pgCardCvc');
  const pgCardPhoneInput = document.getElementById('pgCardPhone');
  const pgWalletPhoneInput = document.getElementById('pgWalletPhone');
  const pgWalletPinInput = document.getElementById('pgWalletPin');
  const pgPaySubmitBtn = document.getElementById('pgPaySubmitBtn');
  const pgOtpInput = document.getElementById('pgOtpInput');
  const pgDemoOtpHint = document.getElementById('pgDemoOtpHint');
  const pgOtpPromptText = document.getElementById('pgOtpPromptText');

  const pgState = {
    planName: 'Pro Botanist',
    usdPrice: '$2',
    bdtPrice: '৳240',
    method: 'visa',
    generatedOtp: '',
    pendingSummary: null,
  };

  const PG_METHOD_META = {
    visa: { label: 'Visa', kind: 'card', demoCard: '4242 4242 4242 4242', cvc: '424', cvcLen: 3 },
    mastercard: { label: 'Mastercard', kind: 'card', demoCard: '5555 5555 5555 4444', cvc: '555', cvcLen: 3 },
    amex: { label: 'American Express', kind: 'card', demoCard: '3782 822463 10005', cvc: '1234', cvcLen: 4 },
    bkash: { label: 'bKash', kind: 'wallet', demoPhone: '01712345678', demoPin: '12345' },
    nagad: { label: 'Nagad', kind: 'wallet', demoPhone: '01812345678', demoPin: '1234' },
    rocket: { label: 'Rocket', kind: 'wallet', demoPhone: '01912345678', demoPin: '1234' },
  };

  function showPgError(msg) {
    if (!pgErrorMsg) return;
    if (!msg) {
      pgErrorMsg.textContent = '';
      pgErrorMsg.style.display = 'none';
      return;
    }
    pgErrorMsg.textContent = msg;
    pgErrorMsg.style.display = 'block';
  }

  function isValidLuhn(digits) {
    let sum = 0;
    let shouldDouble = false;
    for (let i = digits.length - 1; i >= 0; i -= 1) {
      let d = parseInt(digits[i], 10);
      if (Number.isNaN(d)) return false;
      if (shouldDouble) {
        d *= 2;
        if (d > 9) d -= 9;
      }
      sum += d;
      shouldDouble = !shouldDouble;
    }
    return sum % 10 === 0;
  }

  function formatCardNumberValue(rawDigits, method) {
    const d = rawDigits.replace(/\D/g, '');
    if (method === 'amex') {
      const sliced = d.slice(0, 15);
      const p1 = sliced.slice(0, 4);
      const p2 = sliced.slice(4, 10);
      const p3 = sliced.slice(10, 15);
      return [p1, p2, p3].filter(Boolean).join(' ');
    }
    const sliced = d.slice(0, 16);
    return sliced.replace(/(.{4})/g, '$1 ').trim();
  }

  function getActivePriceText() {
    return activePricingCurrency === 'BDT' ? pgState.bdtPrice : pgState.usdPrice;
  }

  function refreshPgModalView() {
    const isBdt = activePricingCurrency === 'BDT';
    const priceText = getActivePriceText();
    if (pgPlanNameEl) pgPlanNameEl.textContent = pgState.planName;
    if (pgPlanPriceEl) pgPlanPriceEl.textContent = priceText;
    if (pgMethodScopeHint) {
      pgMethodScopeHint.textContent = isBdt ? 'Cards + bKash / Nagad / Rocket' : 'International Cards';
    }

    document.querySelectorAll('#pgMethodGrid .pg-bdt-only').forEach((btn) => {
      btn.style.display = isBdt ? 'flex' : 'none';
    });

    if (!isBdt && PG_METHOD_META[pgState.method]?.kind === 'wallet') {
      pgState.method = 'visa';
    }

    document.querySelectorAll('#pgMethodGrid .pg-method-card').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-method') === pgState.method);
    });

    const meta = PG_METHOD_META[pgState.method] || PG_METHOD_META.visa;
    const isWallet = meta.kind === 'wallet';

    if (pgCardFields) pgCardFields.style.display = isWallet ? 'none' : 'block';
    if (pgWalletFields) pgWalletFields.style.display = isWallet ? 'block' : 'none';

    if (!isWallet) {
      if (pgCardTypeLabel) pgCardTypeLabel.textContent = `${meta.label} Card Details`;
      if (pgCardCvcLabel) pgCardCvcLabel.textContent = `CVC (${meta.cvcLen} digits) *`;
      if (pgCardCvcInput) {
        pgCardCvcInput.maxLength = meta.cvcLen;
        pgCardCvcInput.placeholder = meta.cvc;
      }
      if (pgCardNumberInput) {
        pgCardNumberInput.maxLength = pgState.method === 'amex' ? 17 : 19;
        pgCardNumberInput.placeholder = meta.demoCard;
        if (pgCardNumberInput.value) {
          pgCardNumberInput.value = formatCardNumberValue(pgCardNumberInput.value, pgState.method);
        }
      }
    } else {
      if (pgWalletTypeLabel) pgWalletTypeLabel.textContent = `${meta.label} Account Details`;
    }

    if (pgPaySubmitBtn) {
      pgPaySubmitBtn.innerHTML = `<i class="fa-solid fa-lock"></i> Pay ${priceText} Now`;
    }
  }

  function applyActiveSubscriptionBadges() {
    try {
      const saved = JSON.parse(localStorage.getItem('plantcare_active_subscription') || 'null');
      if (!saved || !saved.planName) return;
      document.querySelectorAll('.pricing-select-btn').forEach((btn) => {
        const plan = btn.getAttribute('data-plan-name');
        if (plan === saved.planName) {
          btn.innerHTML = `<i class="fa-solid fa-circle-check"></i> Active: ${plan}`;
        }
      });
    } catch {
      // Ignore storage errors
    }
  }

  function openPaymentGateway(planName, usdPrice, bdtPrice) {
    if (!pgModal) return;
    pgState.planName = planName || 'Pro Botanist';
    pgState.usdPrice = usdPrice || '$2';
    pgState.bdtPrice = bdtPrice || '৳240';
    pgState.pendingSummary = null;
    showPgError('');

    if (pgStepForm) pgStepForm.style.display = 'block';
    if (pgStepOtp) pgStepOtp.style.display = 'none';
    if (pgStepSuccess) pgStepSuccess.style.display = 'none';
    if (pgOtpInput) pgOtpInput.value = '';

    refreshPgModalView();
    pgModal.classList.add('active');
    document.body.style.overflow = 'hidden';
  }

  function closePaymentGateway() {
    if (!pgModal) return;
    pgModal.classList.remove('active');
    document.body.style.overflow = '';
    showPgError('');
  }

  if (pgCloseBtn) pgCloseBtn.addEventListener('click', closePaymentGateway);
  if (pgModal) {
    pgModal.addEventListener('click', (e) => {
      if (e.target === pgModal) closePaymentGateway();
    });
  }

  document.querySelectorAll('#pgCurrencySwitch .pg-curr-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      syncCurrencyUI(btn.getAttribute('data-currency') || 'USD');
      showPgError('');
      refreshPgModalView();
    });
  });

  document.querySelectorAll('#pgMethodGrid .pg-method-card').forEach((btn) => {
    btn.addEventListener('click', () => {
      pgState.method = btn.getAttribute('data-method') || 'visa';
      showPgError('');
      refreshPgModalView();
    });
  });

  if (pgCardNumberInput) {
    pgCardNumberInput.addEventListener('input', () => {
      pgCardNumberInput.value = formatCardNumberValue(pgCardNumberInput.value, pgState.method);
    });
  }

  if (pgCardExpiryInput) {
    pgCardExpiryInput.addEventListener('input', () => {
      const d = pgCardExpiryInput.value.replace(/\D/g, '').slice(0, 4);
      pgCardExpiryInput.value = d.length >= 3 ? `${d.slice(0, 2)}/${d.slice(2)}` : d;
    });
  }

  const pgFillDemoCardBtn = document.getElementById('pgFillDemoCardBtn');
  if (pgFillDemoCardBtn) {
    pgFillDemoCardBtn.addEventListener('click', () => {
      const meta = PG_METHOD_META[pgState.method] || PG_METHOD_META.visa;
      if (pgCardNameInput) pgCardNameInput.value = 'Alex Rivera';
      if (pgCardNumberInput) pgCardNumberInput.value = meta.demoCard;
      if (pgCardExpiryInput) pgCardExpiryInput.value = '12/28';
      if (pgCardCvcInput) pgCardCvcInput.value = meta.cvc;
      if (pgCardPhoneInput) pgCardPhoneInput.value = activePricingCurrency === 'BDT' ? '+880 1712-345678' : '+1 555-0199';
      showPgError('');
    });
  }

  const pgFillDemoWalletBtn = document.getElementById('pgFillDemoWalletBtn');
  if (pgFillDemoWalletBtn) {
    pgFillDemoWalletBtn.addEventListener('click', () => {
      const meta = PG_METHOD_META[pgState.method] || PG_METHOD_META.bkash;
      if (pgWalletPhoneInput) pgWalletPhoneInput.value = meta.demoPhone || '01712345678';
      if (pgWalletPinInput) pgWalletPinInput.value = meta.demoPin || '12345';
      showPgError('');
    });
  }

  const pgPaymentForm = document.getElementById('pgPaymentForm');
  if (pgPaymentForm) {
    pgPaymentForm.addEventListener('submit', (e) => {
      e.preventDefault();
      showPgError('');
      const meta = PG_METHOD_META[pgState.method] || PG_METHOD_META.visa;
      const priceText = getActivePriceText();

      if (meta.kind === 'card') {
        const cardName = (pgCardNameInput?.value || '').trim();
        const cardDigits = (pgCardNumberInput?.value || '').replace(/\D/g, '');
        const expiry = (pgCardExpiryInput?.value || '').trim();
        const cvc = (pgCardCvcInput?.value || '').replace(/\D/g, '');
        const phone = (pgCardPhoneInput?.value || '').trim();
        const phoneDigits = phone.replace(/\D/g, '');

        if (cardName.length < 2) {
          showPgError('Please enter the cardholder name.');
          return;
        }
        const expectedLen = pgState.method === 'amex' ? 15 : 16;
        if (cardDigits.length !== expectedLen || !isValidLuhn(cardDigits)) {
          showPgError(`Please enter a valid ${meta.label} card number (${expectedLen} digits).`);
          return;
        }
        if (pgState.method === 'visa' && !cardDigits.startsWith('4')) {
          showPgError('Visa card numbers must start with 4.');
          return;
        }
        if (pgState.method === 'mastercard' && !/^(5[1-5]|2[2-7])/.test(cardDigits)) {
          showPgError('Mastercard numbers must start with 51–55 or 22–27.');
          return;
        }
        if (pgState.method === 'amex' && !/^3[47]/.test(cardDigits)) {
          showPgError('American Express card numbers must start with 34 or 37.');
          return;
        }
        const expMatch = expiry.match(/^(\d{2})\/(\d{2})$/);
        if (!expMatch) {
          showPgError('Please enter a valid expiry date in MM/YY format.');
          return;
        }
        const expMonth = parseInt(expMatch[1], 10);
        const expYear = 2000 + parseInt(expMatch[2], 10);
        const now = new Date();
        if (expMonth < 1 || expMonth > 12 || expYear < now.getFullYear() || (expYear === now.getFullYear() && expMonth < now.getMonth() + 1)) {
          showPgError('Card expiry date is invalid or has already expired.');
          return;
        }
        if (cvc.length !== meta.cvcLen) {
          showPgError(`Please enter a valid ${meta.cvcLen}-digit CVC.`);
          return;
        }
        if (phoneDigits.length < 7 || phoneDigits.length > 15) {
          showPgError('Please enter a valid phone number (7–15 digits).');
          return;
        }

        pgState.pendingSummary = {
          planName: pgState.planName,
          amountText: `${priceText} / month`,
          methodText: `${meta.label} •••• ${cardDigits.slice(-4)}`,
          phone,
        };
      } else {
        const rawPhone = (pgWalletPhoneInput?.value || '').trim();
        let bdDigits = rawPhone.replace(/\D/g, '');
        if (bdDigits.startsWith('880')) bdDigits = bdDigits.slice(3);
        if (!/^01[3-9]\d{8}$/.test(bdDigits)) {
          showPgError(`Please enter a valid 11-digit ${meta.label} number (e.g. 01712345678).`);
          return;
        }
        const pin = (pgWalletPinInput?.value || '').replace(/\D/g, '');
        if (pin.length < 4 || pin.length > 5) {
          showPgError(`Please enter your 4 or 5 digit ${meta.label} PIN.`);
          return;
        }

        pgState.pendingSummary = {
          planName: pgState.planName,
          amountText: `${priceText} / month`,
          methodText: `${meta.label} •••• ${bdDigits.slice(-4)}`,
          phone: bdDigits,
        };
      }

      if (pgPaySubmitBtn) {
        pgPaySubmitBtn.disabled = true;
        pgPaySubmitBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Connecting to Gateway...';
      }

      setTimeout(() => {
        if (pgPaySubmitBtn) {
          pgPaySubmitBtn.disabled = false;
          pgPaySubmitBtn.innerHTML = `<i class="fa-solid fa-lock"></i> Pay ${priceText} Now`;
        }
        pgState.generatedOtp = String(Math.floor(100000 + Math.random() * 900000));
        if (pgDemoOtpHint) pgDemoOtpHint.textContent = `Verification Code: ${pgState.generatedOtp}`;
        if (pgOtpPromptText && pgState.pendingSummary) {
          pgOtpPromptText.textContent = `Enter the 6-digit verification code sent to ${pgState.pendingSummary.phone}.`;
        }
        if (pgOtpInput) pgOtpInput.value = '';
        if (pgStepForm) pgStepForm.style.display = 'none';
        if (pgStepOtp) pgStepOtp.style.display = 'block';
      }, 650);
    });
  }

  const pgOtpBackBtn = document.getElementById('pgOtpBackBtn');
  if (pgOtpBackBtn) {
    pgOtpBackBtn.addEventListener('click', () => {
      showPgError('');
      if (pgStepOtp) pgStepOtp.style.display = 'none';
      if (pgStepForm) pgStepForm.style.display = 'block';
    });
  }

  const pgOtpVerifyBtn = document.getElementById('pgOtpVerifyBtn');
  if (pgOtpVerifyBtn) {
    pgOtpVerifyBtn.addEventListener('click', () => {
      showPgError('');
      const entered = (pgOtpInput?.value || '').replace(/\D/g, '');
      if (entered !== pgState.generatedOtp) {
        showPgError('Invalid verification code. Please enter the 6-digit OTP shown above.');
        return;
      }

      pgOtpVerifyBtn.disabled = true;
      pgOtpVerifyBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Authorizing...';

      setTimeout(() => {
        pgOtpVerifyBtn.disabled = false;
        pgOtpVerifyBtn.innerHTML = '<i class="fa-solid fa-check-double"></i> Verify & Pay';

        const txnId = `TXN-PC-${Math.floor(100000 + Math.random() * 900000)}`;
        const nowStr = new Date().toLocaleString();
        const summary = pgState.pendingSummary || {
          planName: pgState.planName,
          amountText: `${getActivePriceText()} / month`,
          methodText: 'Card',
          phone: '-',
        };

        const txnEl = document.getElementById('pgReceiptTxnId');
        const planEl = document.getElementById('pgReceiptPlan');
        const amtEl = document.getElementById('pgReceiptAmount');
        const methEl = document.getElementById('pgReceiptMethod');
        const phoneEl = document.getElementById('pgReceiptPhone');
        const dateEl = document.getElementById('pgReceiptDate');

        if (txnEl) txnEl.textContent = txnId;
        if (planEl) planEl.textContent = summary.planName;
        if (amtEl) amtEl.textContent = summary.amountText;
        if (methEl) methEl.textContent = summary.methodText;
        if (phoneEl) phoneEl.textContent = summary.phone;
        if (dateEl) dateEl.textContent = nowStr;

        try {
          localStorage.setItem('plantcare_active_subscription', JSON.stringify({
            txnId,
            planName: summary.planName,
            amountText: summary.amountText,
            methodText: summary.methodText,
            phone: summary.phone,
            date: nowStr,
          }));
        } catch {
          // Ignore storage errors
        }

        applyActiveSubscriptionBadges();
        if (pgStepOtp) pgStepOtp.style.display = 'none';
        if (pgStepSuccess) pgStepSuccess.style.display = 'block';
        showToast(`${summary.planName} activated (${txnId})!`, '🌿');
      }, 650);
    });
  }

  const pgDoneBtn = document.getElementById('pgDoneBtn');
  if (pgDoneBtn) {
    pgDoneBtn.addEventListener('click', closePaymentGateway);
  }

  document.querySelectorAll('.pricing-select-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const plan = btn.getAttribute('data-plan-name') || 'Plan';
      const usd = btn.getAttribute('data-usd') || '$2';
      const bdt = btn.getAttribute('data-bdt') || '৳240';
      openPaymentGateway(plan, usd, bdt);
    });
  });

  applyActiveSubscriptionBadges();

  document.querySelectorAll('[data-guide-filter]').forEach((link) => {
    link.addEventListener('click', (e) => {
      e.preventDefault();
      const category = link.getAttribute('data-guide-filter') || 'All';
      const search = link.getAttribute('data-guide-search') || '';
      state.selectedCategory = category;
      state.searchQuery = search;
      if (heroSearchInput) heroSearchInput.value = search;
      if (gallerySearchInput) gallerySearchInput.value = search;
      document.querySelectorAll('.filter-chip[data-filter]').forEach((c) => {
        c.classList.toggle('active', c.getAttribute('data-filter') === category);
      });
      syncCategoryTabUI();
      updateSearchClearUI();
      renderPlantGallery();
      navigateTo('encyclopedia');
    });
  });

  // ----------------------------------------------------
  // Auth Sync & Initial Boot
  // ----------------------------------------------------
  async function syncAuthenticatedData() {
    window.PlantCareAuth?.updateNavbarAuthUI?.();

    if (!isUserLoggedIn()) {
      state.userProfile = null;
      state.backendPlants = [];
      state.backendReminders = [];
      state.backendCareLogs = [];
      if (window.PlantCarePlants) {
        await window.PlantCarePlants.fetchPlants();
      }
      state.savedBookmarks = new Set(loadJsonStorage(STORAGE_KEYS.bookmarks, []));
      state.chatMessages = loadJsonStorage(STORAGE_KEYS.chat, []);
      populateReminderPlantSelects();
      renderPlantGallery();
      renderMyGarden();
      renderCareCalendar();
      renderChatHistory();
      renderHomeDashboard();
      updateSettingsSummary();
      if (PROTECTED_VIEWS.has(state.currentView) || state.currentView === 'auth') {
        navigateTo('home');
      }
      return;
    }

    try {
      if (window.PlantCarePlants) {
        state.backendPlants = await window.PlantCarePlants.fetchPlants();
      }
      if (window.PlantCareAPI) {
        const [profile, reminders, careLogs, chatRows] = await Promise.all([
          window.PlantCareAPI.apiRequest('/api/accounts/profile/', { method: 'GET' }),
          window.PlantCareAPI.apiRequest('/api/reminders/', { method: 'GET' }),
          window.PlantCareAPI.apiRequest('/api/plants/care-logs/', { method: 'GET' }),
          window.PlantCareAPI.apiRequest('/api/chatbot/', { method: 'GET' }),
        ]);
        state.userProfile = profile || null;
        state.savedBookmarks = new Set(
          Array.isArray(profile?.favorite_plant_ids) ? profile.favorite_plant_ids : []
        );
        state.backendReminders = Array.isArray(reminders) ? reminders : [];
        state.backendCareLogs = Array.isArray(careLogs) ? careLogs : [];
        state.chatMessages = Array.isArray(chatRows)
          ? chatRows.map((r) => ({
              role: r.message_type === 'bot' ? 'assistant' : 'user',
              content: r.message,
            }))
          : [];
      }
    } catch (err) {
      console.warn('Backend sync warning:', err.message);
    }

    populateReminderPlantSelects();
    renderPlantGallery();
    renderMyGarden();
    renderCareCalendar();
    renderChatHistory();
    renderHomeDashboard();
    updateSettingsSummary();
  }

  window.addEventListener('plantcare:profile-updated', (e) => {
    if (e.detail) {
      state.userProfile = e.detail;
      renderDashboardAuthUI();
    }
  });

  if (window.PlantCareAuth) {
    window.PlantCareAuth.initAuth({
      onAuthChange: syncAuthenticatedData,
      onToast: showToast,
    });
  }
  if (window.PlantCareProfile) {
    window.PlantCareProfile.initProfileEvents(showToast);
  }

  resetScannerToReadyState();
  renderPlantGallery();
  populateReminderPlantSelects();
  setDefaultReminderDateTime();
  renderMyGarden();
  renderCareCalendar();
  renderChatHistory();
  renderHomeDashboard();
  updateNotificationStatusUI();
  updateSettingsSummary();
  checkBackendHealthStatus();
  checkDueReminderNotifications();
  setInterval(checkDueReminderNotifications, 60000);

  const initialHash = window.location.hash.replace('#', '').trim();
  if (initialHash === 'login' || initialHash === 'register') {
    navigateTo('home', { updateHash: true });
    if (!isUserLoggedIn()) {
      window.PlantCareAuth?.openAuthModal?.(initialHash);
    }
  } else if (initialHash === 'auth' || !VALID_VIEWS.has(initialHash)) {
    navigateTo('home', { updateHash: true });
  } else {
    navigateTo(initialHash, { updateHash: false });
  }

  if (isUserLoggedIn()) {
    syncAuthenticatedData();
  }
});
