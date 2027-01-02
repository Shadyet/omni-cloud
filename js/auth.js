/* ==========================================================================
   OmniCloud — Account Header & OAuth Session Menu (No Password Prompts)
   ========================================================================== */

class AuthManager {
  init() {
    this.refreshFromProviders();
    this._bindEvents();
  }

  refreshFromProviders() {
    const providers = typeof storageEngine !== 'undefined' ? storageEngine.getProviders() : [];
    const active = providers.find(p => p.status === 'connected') || providers[0] || null;

    const avatarEl  = document.getElementById('user-avatar');
    const nameEl    = document.getElementById('user-name');
    const ddAvatar  = document.getElementById('profile-dropdown-avatar');
    const ddName    = document.getElementById('profile-dropdown-name');
    const ddEmail   = document.getElementById('profile-dropdown-email');
    const pdConnect = document.getElementById('pd-signin');
    const pdSignout = document.getElementById('pd-signout');

    if (active) {
      const label = active.displayName || active.user || active.name || 'Connected';
      const email = active.email || active.user || '';
      const initials = label.split(/\s+/).filter(Boolean).map(w => w[0]).join('').slice(0, 2).toUpperCase() || 'OC';

      if (avatarEl)  avatarEl.textContent = initials;
      if (nameEl)    nameEl.textContent = label;
      if (ddAvatar)  ddAvatar.textContent = initials;
      if (ddName)    ddName.textContent = label;
      if (ddEmail)   ddEmail.textContent = email;
      if (pdConnect) pdConnect.style.display = '';
      if (pdSignout) pdSignout.style.display = '';
    } else {
      if (avatarEl)  avatarEl.textContent = '?';
      if (nameEl)    nameEl.textContent = 'Connect';
      if (ddAvatar)  ddAvatar.textContent = '?';
      if (ddName)    ddName.textContent = 'No account connected';
      if (ddEmail)   ddEmail.textContent = 'Sign in with a cloud provider';
      if (pdConnect) pdConnect.style.display = '';
      if (pdSignout) pdSignout.style.display = 'none';
    }
  }

  _bindEvents() {
    const profileBtn = document.getElementById('user-profile-btn');
    const dropdown   = document.getElementById('profile-dropdown');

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

    document.getElementById('pd-signin')?.addEventListener('click', () => {
      closeDropdown();
      if (typeof app !== 'undefined') app.openAddProviderModal();
    });

    document.getElementById('pd-signout')?.addEventListener('click', () => {
      closeDropdown();
      const providers = storageEngine.getProviders();
      if (!providers.length) return;
      if (!confirm('Disconnect all cloud accounts from this browser? (No cloud files will be deleted.)')) return;
      providers.forEach(p => storageEngine.deleteProvider(p.id));
      this.refreshFromProviders();
      if (typeof app !== 'undefined') {
        app.renderProviders();
        app.populateTransferSelects();
        ChartEngine.renderStorageDonutChart('storage-donut-chart', []);
        ChartEngine.renderFileTypeBreakdown('file-type-breakdown-chart', []);
        fileManager.render();
        app.updateHeaderStorageStats();
        app.showToast('Disconnected all accounts from this browser.');
      }
    });
  }
}

const authManager = new AuthManager();
document.addEventListener('DOMContentLoaded', () => authManager.init());
