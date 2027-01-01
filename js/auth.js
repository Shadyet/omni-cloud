/* ==========================================================================
   OmniCloud — Demo Local Session Manager
   ========================================================================== */

class AuthManager {
  constructor() {
    this.STORAGE_KEY = 'omnicloud_auth_session_v1';
    this.currentUser = null;
  }

  init() {
    const saved = localStorage.getItem(this.STORAGE_KEY);
    if (saved) {
      try { this.currentUser = JSON.parse(saved); }
      catch { this.currentUser = null; }
    }

    if (!this.currentUser) {
      this.currentUser = {
        name: 'Alex Dev',
        email: 'alex.dev@gmail.com',
        initials: 'AD'
      };
      this._save();
    }

    this._updateUI();
    this._bindEvents();
  }

  _save() {
    localStorage.setItem(this.STORAGE_KEY, JSON.stringify(this.currentUser));
  }

  signIn(email, password) {
    if (!email || !email.includes('@') || password.length < 1) {
      return { ok: false, msg: 'Please enter a valid email and demo password.' };
    }
    const name = email.split('@')[0].replace(/[._-]/g, ' ')
      .split(' ').filter(Boolean).map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ') || 'Demo User';
    const initials = name.split(' ').map(n => n[0]).join('').substring(0, 2).toUpperCase() || 'DU';
    this.currentUser = { name, email, initials };
    this._save();
    this._updateUI();
    return { ok: true };
  }

  signUp(name, email, password) {
    if (!name || !email || !email.includes('@')) {
      return { ok: false, msg: 'Name and a valid email address are required.' };
    }
    if (password.length < 6) {
      return { ok: false, msg: 'Password must be at least 6 characters.' };
    }
    const initials = name.trim().split(' ').filter(Boolean).map(n => n[0]).join('').substring(0, 2).toUpperCase() || 'OC';
    this.currentUser = { name: name.trim(), email: email.trim(), initials };
    this._save();
    this._updateUI();
    return { ok: true };
  }

  signOut() {
    this.currentUser = null;
    localStorage.removeItem(this.STORAGE_KEY);
    this._updateUI();
  }

  _el(id) { return document.getElementById(id); }

  _updateUI() {
    const u = this.currentUser;

    const avatarEl   = this._el('user-avatar');
    const nameEl     = this._el('user-name');
    const ddAvatar   = this._el('profile-dropdown-avatar');
    const ddName     = this._el('profile-dropdown-name');
    const ddEmail    = this._el('profile-dropdown-email');
    const pdSignin   = this._el('pd-signin');
    const pdSignout  = this._el('pd-signout');

    if (u) {
      if (avatarEl)  avatarEl.textContent  = u.initials || 'AD';
      if (nameEl)    nameEl.textContent    = u.name || 'Account';
      if (ddAvatar)  ddAvatar.textContent  = u.initials || 'AD';
      if (ddName)    ddName.textContent    = u.name || 'Account';
      if (ddEmail)   ddEmail.textContent   = u.email || '';
      if (pdSignin)  pdSignin.style.display  = 'none';
      if (pdSignout) pdSignout.style.display = '';
    } else {
      if (avatarEl)  avatarEl.textContent  = '?';
      if (nameEl)    nameEl.textContent    = 'Sign In';
      if (ddAvatar)  ddAvatar.textContent  = '?';
      if (ddName)    ddName.textContent    = 'Guest';
      if (ddEmail)   ddEmail.textContent   = 'Not signed in (Demo)';
      if (pdSignin)  pdSignin.style.display  = '';
      if (pdSignout) pdSignout.style.display = 'none';
    }
  }

  _bindEvents() {
    const profileBtn = this._el('user-profile-btn');
    const dropdown   = this._el('profile-dropdown');

    const closeDropdown = () => {
      dropdown?.classList.remove('open');
      profileBtn?.setAttribute('aria-expanded', 'false');
    };

    if (profileBtn && dropdown) {
      profileBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const isOpen = dropdown.classList.toggle('open');
        profileBtn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
      });
      document.addEventListener('click', closeDropdown);
    }

    const pdSettings = this._el('pd-settings');
    const pdSignin   = this._el('pd-signin');
    const pdSignout  = this._el('pd-signout');

    if (pdSettings) {
      pdSettings.addEventListener('click', () => {
        closeDropdown();
        this._openModal('signin');
      });
    }
    if (pdSignin) {
      pdSignin.addEventListener('click', () => {
        closeDropdown();
        this._openModal('signin');
      });
    }
    if (pdSignout) {
      pdSignout.addEventListener('click', () => {
        closeDropdown();
        this.signOut();
        if (typeof app !== 'undefined' && app.showToast) {
          app.showToast('Signed out of demo session.', 'info');
        }
      });
    }

    const tabSignin = this._el('auth-tab-signin');
    const tabSignup = this._el('auth-tab-signup');

    if (tabSignin) tabSignin.addEventListener('click', () => this._switchTab('signin'));
    if (tabSignup) tabSignup.addEventListener('click', () => this._switchTab('signup'));

    const authModal = this._el('auth-modal');
    if (authModal) {
      authModal.querySelectorAll('.modal-close, .modal-cancel').forEach(el => {
        el.addEventListener('click', () => authModal.classList.remove('active'));
      });
      authModal.addEventListener('click', (e) => {
        if (e.target === authModal) authModal.classList.remove('active');
      });
    }

    const submitBtn = this._el('auth-submit-btn');
    if (submitBtn) {
      submitBtn.addEventListener('click', () => this._handleSubmit());
    }

    ['signin-email', 'signin-password', 'signup-name', 'signup-email', 'signup-password'].forEach(id => {
      const el = this._el(id);
      if (el) el.addEventListener('keydown', (e) => { if (e.key === 'Enter') this._handleSubmit(); });
    });
  }

  _currentTab = 'signin';

  _openModal(tab = 'signin') {
    const modal = this._el('auth-modal');
    if (!modal) return;
    this._switchTab(tab);
    modal.classList.add('active');
    setTimeout(() => {
      const firstInput = tab === 'signin' ? this._el('signin-email') : this._el('signup-name');
      if (firstInput) firstInput.focus();
    }, 80);
  }

  _switchTab(tab) {
    this._currentTab = tab;

    const tabSignin   = this._el('auth-tab-signin');
    const tabSignup   = this._el('auth-tab-signup');
    const panelSignin = this._el('auth-panel-signin');
    const panelSignup = this._el('auth-panel-signup');
    const label       = this._el('auth-submit-label');
    const titleText   = this._el('auth-modal-title-text');

    if (tab === 'signin') {
      tabSignin?.classList.add('active');
      tabSignin?.setAttribute('aria-selected', 'true');
      tabSignup?.classList.remove('active');
      tabSignup?.setAttribute('aria-selected', 'false');
      if (panelSignin) panelSignin.style.display = '';
      if (panelSignup) panelSignup.style.display = 'none';
      if (label)       label.textContent     = 'Sign In';
      if (titleText)   titleText.textContent = 'Sign In to OmniCloud (Demo)';
    } else {
      tabSignup?.classList.add('active');
      tabSignup?.setAttribute('aria-selected', 'true');
      tabSignin?.classList.remove('active');
      tabSignin?.setAttribute('aria-selected', 'false');
      if (panelSignup) panelSignup.style.display = '';
      if (panelSignin) panelSignin.style.display = 'none';
      if (label)       label.textContent     = 'Create Account';
      if (titleText)   titleText.textContent = 'Create Demo Account';
    }

    const errSignin = this._el('signin-error');
    const errSignup = this._el('signup-error');
    if (errSignin) errSignin.style.display = 'none';
    if (errSignup) errSignup.style.display = 'none';
  }

  _handleSubmit() {
    if (this._currentTab === 'signin') {
      const email    = this._el('signin-email')?.value?.trim() || '';
      const password = this._el('signin-password')?.value || '';
      const result   = this.signIn(email, password);
      if (!result.ok) {
        const errEl = this._el('signin-error');
        if (errEl) { errEl.textContent = result.msg; errEl.style.display = 'block'; }
        return;
      }
    } else {
      const name     = this._el('signup-name')?.value?.trim() || '';
      const email    = this._el('signup-email')?.value?.trim() || '';
      const password = this._el('signup-password')?.value || '';
      const result   = this.signUp(name, email, password);
      if (!result.ok) {
        const errEl = this._el('signup-error');
        if (errEl) { errEl.textContent = result.msg; errEl.style.display = 'block'; }
        return;
      }
    }

    this._el('auth-modal')?.classList.remove('active');

    if (typeof app !== 'undefined' && app.showToast) {
      const greeting = this._currentTab === 'signin' ? 'Signed in (demo)' : 'Demo account created';
      app.showToast(`${greeting}: ${this.currentUser?.name}`, 'success');
    }
  }
}

const authManager = new AuthManager();
document.addEventListener('DOMContentLoaded', () => authManager.init());
