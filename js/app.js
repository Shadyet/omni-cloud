/* ==========================================================================
   OmniCloud - Main Application Controller & UI Coordinator
   ========================================================================== */

class App {
  constructor() {
    this.THEME_KEY = 'omnicloud_theme';
    this.currentTheme = this.resolveTheme();
  }

  resolveTheme() {
    const saved = localStorage.getItem(this.THEME_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }

  applyTheme(theme) {
    this.currentTheme = theme;
    document.documentElement.setAttribute('data-theme', theme);
    document.documentElement.setAttribute('data-bs-theme', theme);
    this.updateThemeIcon();
  }

  async init() {
    this.applyTheme(this.currentTheme);

    // Follow OS light/dark changes automatically if user has not manually overridden
    if (window.matchMedia) {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      mq.addEventListener('change', (e) => {
        if (!localStorage.getItem(this.THEME_KEY)) {
          this.applyTheme(e.matches ? 'dark' : 'light');
        }
      });
    }

    await storageEngine.init();

    if (typeof firebaseAuth !== 'undefined') {
      await firebaseAuth.init();
    }

    this.renderProviders();
    this.updateHeaderStorageStats();

    fileManager.init();
    transferEngine.init();

    this.populateTransferSelects();

    ChartEngine.renderStorageDonutChart('storage-donut-chart', storageEngine.getProviders());
    ChartEngine.renderFileTypeBreakdown('file-type-breakdown-chart', storageEngine.getFiles());

    this.bindGlobalEvents();
  }

  switchView(view) {
    document.querySelectorAll('.nav-item, .mobile-bottom-nav-item').forEach(el => {
      const isMatch = el.dataset.view === view;
      el.classList.toggle('active', isMatch);
      if (isMatch) el.setAttribute('aria-current', 'page');
      else el.removeAttribute('aria-current');
    });

    document.querySelectorAll('.view-panel').forEach(panel => panel.classList.remove('active'));
    const targetPanel = document.getElementById(`panel-${view}`);
    if (targetPanel) targetPanel.classList.add('active');

    if (view === 'dashboard') {
      ChartEngine.renderStorageDonutChart('storage-donut-chart', storageEngine.getProviders());
      ChartEngine.renderFileTypeBreakdown('file-type-breakdown-chart', storageEngine.getFiles());
    }
  }

  openAddProviderModal() {
    const modal = document.getElementById('add-provider-modal');
    if (!modal) return;
    modal.classList.add('active');
    this._resetOAuthState();
    const type = document.getElementById('provider-type-select')?.value;
    this._onProviderTypeChange(type);
    this.runAutoDetect();
  }

  bindGlobalEvents() {
    const sidebar = document.getElementById('app-sidebar');
    const sidebarBackdrop = document.getElementById('sidebar-backdrop');
    const mobileMenuBtn = document.getElementById('mobile-menu-btn');
    const sidebarCloseBtn = document.getElementById('sidebar-close-btn');

    const closeSidebar = () => {
      sidebar?.classList.remove('open');
      sidebarBackdrop?.classList.remove('active');
    };

    const toggleSidebar = () => {
      const willOpen = !sidebar?.classList.contains('open');
      sidebar?.classList.toggle('open', willOpen);
      sidebarBackdrop?.classList.toggle('active', willOpen);
    };

    mobileMenuBtn?.addEventListener('click', toggleSidebar);
    sidebarCloseBtn?.addEventListener('click', closeSidebar);
    sidebarBackdrop?.addEventListener('click', closeSidebar);

    // Escape closes active modals, menus, dropdowns, and mobile sidebar
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      closeSidebar();
      document.getElementById('profile-dropdown')?.classList.remove('open');
      document.getElementById('user-profile-btn')?.setAttribute('aria-expanded', 'false');
      document.getElementById('win-sort-menu')?.classList.remove('show');
      document.getElementById('file-context-menu')?.classList.remove('show');
      document.querySelectorAll('.modal-overlay.active').forEach(m => {
        m.classList.remove('active');
        if (m.id === 'add-provider-modal') this._resetOAuthState();
      });
    });

    window.addEventListener('resize', () => {
      if (window.innerWidth >= 640) closeSidebar();
    });

    // Navigation Tabs (Sidebar + Phone Bottom Bar)
    document.querySelectorAll('.nav-item, .mobile-bottom-nav-item').forEach(item => {
      item.addEventListener('click', () => {
        this.switchView(item.dataset.view);
        closeSidebar();
      });
    });

    // Global Search Bar -> switches to Explorer and filters
    const globalSearchInput = document.getElementById('global-search-input');
    if (globalSearchInput) {
      globalSearchInput.addEventListener('input', (e) => {
        const val = e.target.value;
        if (val.trim()) {
          this.switchView('explorer');
        }
        fileManager.setSearchQuery(val, false);
      });
    }

    // Theme Toggle (overrides OS preference)
    const themeBtn = document.getElementById('theme-toggle-btn');
    if (themeBtn) {
      themeBtn.addEventListener('click', () => {
        const nextTheme = this.currentTheme === 'dark' ? 'light' : 'dark';
        localStorage.setItem(this.THEME_KEY, nextTheme);
        this.applyTheme(nextTheme);
      });
    }

    // Notifications Button
    document.getElementById('notifications-btn')?.addEventListener('click', () => {
      const providers = storageEngine.getProviders().length;
      const files = storageEngine.getFiles().length;
      this.showToast(`Demo status: ${providers} provider(s), ${files} item(s) in browser storage.`);
    });

    // Connect Provider Triggers
    document.getElementById('connect-provider-btn')?.addEventListener('click', () => this.openAddProviderModal());
    document.getElementById('accounts-connect-btn')?.addEventListener('click', () => this.openAddProviderModal());

    // Delegated empty-state Connect button
    document.getElementById('provider-cards-container')?.addEventListener('click', (e) => {
      if (e.target.closest('[data-open-connect]')) {
        this.openAddProviderModal();
      }
    });

    // Provider Type Change
    const providerTypeSelect = document.getElementById('provider-type-select');
    if (providerTypeSelect) {
      providerTypeSelect.addEventListener('change', (e) => {
        this._onProviderTypeChange(e.target.value);
        this.runAutoDetect();
      });
    }

    // OAuth Popup Sign-In button
    document.getElementById('oauth-popup-btn')?.addEventListener('click', () => this._startOAuthPopup());

    // Token input paste/input handler
    const tokenInputEl = document.getElementById('provider-token-input');
    if (tokenInputEl) {
      tokenInputEl.addEventListener('input', () => {
        if (tokenInputEl.value.trim().length > 20) {
          this.runAutoDetect();
        }
      });
    }

    // Save Firebase Config
    const saveFirebaseBtn = document.getElementById('save-firebase-config-btn');
    if (saveFirebaseBtn) {
      saveFirebaseBtn.addEventListener('click', async () => {
        const input = document.getElementById('firebase-config-input');
        const errEl = document.getElementById('firebase-config-error');
        if (!input || !errEl) return;

        const parsed = firebaseAuth.parseConfigFromText(input.value.trim());
        if (!parsed || !firebaseAuth.isValidConfig(parsed)) {
          errEl.textContent = 'Invalid Firebase configuration. Please check apiKey, projectId, and authDomain.';
          errEl.style.display = 'block';
          return;
        }

        errEl.style.display = 'none';
        firebaseAuth.saveConfig(parsed);
        const ok = await firebaseAuth.init();

        if (ok) {
          document.getElementById('firebase-setup-modal')?.classList.remove('active');
          this.showToast('Firebase configuration saved locally.', 'success');
        } else {
          errEl.textContent = 'Failed to initialize Firebase with provided configuration.';
          errEl.style.display = 'block';
        }
      });
    }

    // In-App Demo OAuth Modal Handlers
    const oauthNextBtn = document.getElementById('oauth-next-btn');
    const oauthEmailInput = document.getElementById('oauth-email-input');
    const oauthEmailErr = document.getElementById('oauth-email-error');

    if (oauthNextBtn) {
      oauthNextBtn.addEventListener('click', () => {
        const email = oauthEmailInput?.value?.trim() || '';
        if (!email || !email.includes('@')) {
          if (oauthEmailErr) {
            oauthEmailErr.textContent = 'Please enter a valid demo email address.';
            oauthEmailErr.style.display = 'block';
          }
          oauthEmailInput?.focus();
          return;
        }
        if (oauthEmailErr) oauthEmailErr.style.display = 'none';
        document.getElementById('oauth-step-1')?.style.setProperty('display', 'none');
        document.getElementById('oauth-step-3')?.style.setProperty('display', 'block');
      });

      oauthEmailInput?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          oauthNextBtn.click();
        }
      });
    }

    // Quick Fill Demo Button
    document.getElementById('oauth-quick-fill-btn')?.addEventListener('click', () => {
      if (oauthEmailInput) oauthEmailInput.value = 'alex.workspace@gmail.com';
      oauthNextBtn?.click();
    });

    const oauthAllowBtn = document.getElementById('oauth-allow-btn');
    if (oauthAllowBtn) {
      oauthAllowBtn.addEventListener('click', async () => {
        const email = oauthEmailInput?.value?.trim() || 'user@cloud.com';
        const type = document.getElementById('provider-type-select')?.value || 'gdrive';
        const nameInput = document.getElementById('provider-name-input');
        const providerLabel = { gdrive: 'Google Drive', onedrive: 'Microsoft OneDrive', dropbox: 'Dropbox Cloud' }[type] || 'Cloud Drive';

        const mockToken = `mock_${type}_${btoa(email)}`;
        this._oauthToken = mockToken;
        this._oauthEmail = email;
        this._detectedUser = email;
        const userInput = document.getElementById('provider-user-input');
        if (userInput) userInput.value = email;

        try {
          const quota = await cloudIntegrator.autoDetectQuota(type, { token: mockToken });
          const totalInp = document.getElementById('provider-storage-input');
          const usedInp  = document.getElementById('provider-used-input');
          const quotaBtn = document.getElementById('quota-status-text');
          if (totalInp && quota.totalStorageGB) totalInp.value = quota.totalStorageGB;
          if (usedInp && quota.usedStorageGB !== undefined) usedInp.value = quota.usedStorageGB;
          if (quotaBtn) quotaBtn.textContent = `${quota.totalStorageGB} GB total · ${quota.usedStorageGB} GB used (Demo)`;
        } catch (e) {}

        if (nameInput) nameInput.value = `${providerLabel} (${email})`;

        const statusEl   = document.getElementById('oauth-token-status');
        const statusText = document.getElementById('oauth-token-status-text');
        if (statusEl) {
          if (statusText) statusText.textContent = `Demo signed in as ${email}`;
          statusEl.style.display = 'flex';
        }

        const popupLabel = document.getElementById('oauth-popup-label');
        if (popupLabel) popupLabel.textContent = `Signed in as ${email.split('@')[0]} (Demo)`;

        document.getElementById('oauth-modal')?.classList.remove('active');
        this.showToast(`${providerLabel} demo connected. Importing sample files...`);
        setTimeout(() => {
          document.getElementById('connect-submit-btn')?.click();
        }, 200);
      });
    }

    // Listen for token arriving from OAuth popup callback
    window.addEventListener('message', async (ev) => {
      if (ev.origin !== window.location.origin) return;
      if (ev.data?.type === 'OMNICLOUD_OAUTH_TOKEN') {
        const token = ev.data.access_token;
        this._oauthToken = token;
        const statusEl   = document.getElementById('oauth-token-status');
        const statusText = document.getElementById('oauth-token-status-text');
        if (statusEl && statusText) {
          statusText.textContent = 'Signed in. Files will be imported when you connect.';
          statusEl.style.display = 'flex';
        }
        const tokenInput = document.getElementById('provider-token-input');
        if (tokenInput) tokenInput.value = token;
        await this.runAutoDetect();
      }
      if (ev.data?.type === 'OMNICLOUD_OAUTH_ERROR') {
        this.showToast(`OAuth error: ${ev.data.error}`, 'error');
      }
    });

    // Scan Computer Drive (Browser File System Access API)
    const scanDriveBtn = document.getElementById('scan-drive-btn');
    if (scanDriveBtn) {
      scanDriveBtn.addEventListener('click', async () => {
        if (!('showDirectoryPicker' in window)) {
          this.showToast('Folder picker is not supported in this browser. Use Upload File instead.', 'warning');
          return;
        }
        const result = await cloudIntegrator.scanLocalFolderDrive();
        if (result && result.success) {
          const now = new Date().toISOString();
          const newProvider = {
            id: 'local_disk_' + Date.now(),
            name: `Drive (${result.driveName})`,
            type: 'local_disk',
            icon: 'ph-hard-drive',
            color: 'var(--accent)',
            status: 'connected',
            user: result.user || `Local Disk (${result.driveName})`,
            email: 'local@device',
            totalStorageGB: result.totalStorageGB,
            usedStorageGB: result.usedStorageGB,
            freeStorageGB: Math.max(0, parseFloat((result.totalStorageGB - result.usedStorageGB).toFixed(2))),
            region: 'Local Browser Session',
            credentials: { driveName: result.driveName, connectedAt: now },
            connectedAt: now,
            lastSync: now,
            fileCount: result.files ? result.files.length : 0
          };
          await storageEngine.addProvider(newProvider);

          if (result.files && result.files.length) {
            result.files.forEach(f => storageEngine.addFile(f));
          }

          this.renderProviders();
          this.populateTransferSelects();
          ChartEngine.renderStorageDonutChart('storage-donut-chart', storageEngine.getProviders());
          ChartEngine.renderFileTypeBreakdown('file-type-breakdown-chart', storageEngine.getFiles());
          fileManager.render();
          this.updateHeaderStorageStats();
          this.showToast(`Scanned folder "${result.driveName}": ${result.files.length} files added locally.`, 'success');
        }
      });
    }

    // Save Provider Submit
    const saveProviderForm = document.getElementById('add-provider-form');
    if (saveProviderForm) {
      saveProviderForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const type = document.getElementById('provider-type-select').value;
        const name = document.getElementById('provider-name-input').value || 'Connected Demo Storage';
        const token = this._oauthToken || document.getElementById('provider-token-input')?.value || '';
        const totalGB = parseFloat(document.getElementById('provider-storage-input').value) || 100;
        const usedGB  = parseFloat(document.getElementById('provider-used-input').value) || 0;

        const icons = {
          local_disk: 'ph-hard-drive',
          gdrive: 'ph-google-logo',
          dropbox: 'ph-dropbox-logo',
          aws_s3: 'ph-amazon-logo',
          onedrive: 'ph-microsoft-teams-logo',
          mega: 'ph-shield-check'
        };

        const userEmailInput = document.getElementById('provider-user-input')?.value?.trim();
        let userIdentifier = userEmailInput || this._detectedUser || this._oauthEmail || document.getElementById('oauth-email-input')?.value || '';
        if (!userIdentifier) {
          const emailMatch = name.match(/[\w.+-]+@[\w-]+\.[\w.-]+/);
          if (emailMatch) userIdentifier = emailMatch[0];
        }
        if (!userIdentifier) {
          if (type === 'local_disk') userIdentifier = 'Local Browser Storage';
          else if (type === 'gdrive') userIdentifier = 'Demo Google Drive';
          else if (type === 'dropbox') userIdentifier = 'Demo Dropbox';
          else if (type === 'onedrive') userIdentifier = 'Demo OneDrive';
          else if (type === 'aws_s3') userIdentifier = 'Demo AWS S3 Bucket';
          else userIdentifier = `${name} (Demo)`;
        }

        const email = (userIdentifier.includes('@') ? userIdentifier : '') || (authManager?.currentUser?.email || '');
        const providerId = type + '_' + Date.now();
        const now = new Date().toISOString();

        const newProvider = {
          id: providerId,
          name: name,
          type: type,
          icon: icons[type] || 'ph-cloud',
          color: 'var(--accent)',
          status: 'connected',
          user: userIdentifier,
          email: email,
          totalStorageGB: totalGB,
          usedStorageGB: usedGB,
          freeStorageGB: Math.max(0, parseFloat((totalGB - usedGB).toFixed(2))),
          region: this._detectedRegion || 'Browser Demo',
          credentials: {
            token: token,
            type: type,
            savedAt: now
          },
          connectedAt: now,
          lastSync: now,
          fileCount: 0
        };

        await storageEngine.addProvider(newProvider);

        try {
          const cloudFiles = await cloudIntegrator.fetchFiles(type, token, providerId);
          if (cloudFiles && cloudFiles.length) {
            cloudFiles.forEach(f => storageEngine.addFile(f));
            newProvider.fileCount = cloudFiles.length;
            await storageEngine.addProvider(newProvider);
          }
        } catch (err) {
          console.warn('File fetch warning:', err);
        }

        this.renderProviders();
        this.populateTransferSelects();
        ChartEngine.renderStorageDonutChart('storage-donut-chart', storageEngine.getProviders());
        ChartEngine.renderFileTypeBreakdown('file-type-breakdown-chart', storageEngine.getFiles());
        fileManager.render();
        this.updateHeaderStorageStats();

        document.getElementById('add-provider-modal').classList.remove('active');
        this._resetOAuthState();
        this.showToast(`Connected demo account: ${name}`, 'success');
      });
    }

    // Modal Closers
    document.querySelectorAll('.modal-close, .modal-cancel').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.modal-overlay').forEach(m => m.classList.remove('active'));
        if (btn.closest('#add-provider-modal') || !btn.closest('.modal-overlay')) {
          this._resetOAuthState();
        }
      });
    });

    document.querySelectorAll('.modal-overlay').forEach(overlay => {
      overlay.addEventListener('click', (e) => {
        if (e.target === overlay) {
          overlay.classList.remove('active');
          if (overlay.id === 'add-provider-modal') this._resetOAuthState();
        }
      });
    });

    // Context Menu Items
    document.getElementById('ctx-share')?.addEventListener('click', () => {
      if (fileManager.activeContextMenuFile) {
        this.openShareModal(fileManager.activeContextMenuFile);
      }
    });

    document.getElementById('ctx-download')?.addEventListener('click', () => {
      if (fileManager.activeContextMenuFile) {
        this.downloadFile(fileManager.activeContextMenuFile.id);
      }
    });

    document.getElementById('ctx-delete')?.addEventListener('click', () => {
      if (fileManager.activeContextMenuFile) {
        fileManager.deleteSelected();
      }
    });
  }

  updateThemeIcon() {
    const btn = document.getElementById('theme-toggle-btn');
    const icon = btn?.querySelector('i');
    if (icon) {
      icon.className = this.currentTheme === 'dark' ? 'ph ph-sun' : 'ph ph-moon';
    }
    if (btn) {
      const label = this.currentTheme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';
      btn.setAttribute('aria-label', label);
      btn.setAttribute('title', label);
    }
  }

  /* ── Provider Type UI helpers ───────────────────────── */

  async _onProviderTypeChange(type) {
    const nameInput   = document.getElementById('provider-name-input');
    const totalInput  = document.getElementById('provider-storage-input');
    const usedInput   = document.getElementById('provider-used-input');
    const quotaStatus = document.getElementById('quota-status-text');
    const signinSec   = document.getElementById('cloud-signin-section');
    const popupLabel  = document.getElementById('oauth-popup-label');
    const popupIcon   = document.getElementById('oauth-popup-icon');

    const defaults = {
      gdrive:     { name: 'Google Drive (Demo)',     total: 15.0,  used: 6.0,  label: 'Demo Google sign-in',    icon: 'ph-google-logo' },
      onedrive:   { name: 'OneDrive (Demo)',         total: 5.0,   used: 2.0,  label: 'Demo Microsoft sign-in', icon: 'ph-microsoft-teams-logo' },
      dropbox:    { name: 'Dropbox (Demo)',          total: 2.0,   used: 1.0,  label: 'Demo Dropbox sign-in',   icon: 'ph-dropbox-logo' },
      local_disk: { name: 'Local Browser Storage',   total: 512.0, used: 12.4, label: null },
      aws_s3:     { name: 'AWS S3 Bucket (Demo)',    total: 100.0, used: 0.0,  label: null }
    };

    const d = defaults[type] || defaults.gdrive;
    if (nameInput) nameInput.value = d.name;
    if (totalInput) totalInput.value = d.total.toFixed(1);
    if (usedInput) usedInput.value = d.used.toFixed(2);
    const userInput = document.getElementById('provider-user-input');
    const userPlaceholders = {
      gdrive: 'user@gmail.com',
      onedrive: 'user@outlook.com',
      dropbox: 'user@dropbox.com',
      local_disk: 'Local Browser Session',
      aws_s3: 's3-bucket-name'
    };
    if (userInput) {
      userInput.placeholder = userPlaceholders[type] || 'Account Identifier / Email';
      if (!userInput.value && typeof authManager !== 'undefined' && authManager.currentUser?.email && type !== 'local_disk') {
        userInput.value = authManager.currentUser.email;
      }
    }

    if (type === 'local_disk') {
      try {
        const est = await cloudIntegrator.fetchBrowserStorageQuota();
        if (est && est.totalStorageGB) {
          if (totalInput) totalInput.value = est.totalStorageGB;
          if (usedInput) usedInput.value = est.usedStorageGB;
          if (quotaStatus) quotaStatus.textContent = `Browser quota: ${est.totalStorageGB} GB`;
        }
      } catch {}
    }

    if (signinSec) signinSec.style.display = d.label ? 'block' : 'none';
    if (d.label) {
      if (popupLabel) popupLabel.textContent = d.label;
      if (popupIcon) popupIcon.className = `ph ${d.icon}`;
    }
  }

  async _startOAuthPopup() {
    const type = document.getElementById('provider-type-select')?.value || 'gdrive';
    this.openInAppOAuthModal(type);
  }

  openInAppOAuthModal(type) {
    const modalTitle = document.getElementById('oauth-modal-title');
    if (modalTitle) {
      if (type === 'gdrive') {
        modalTitle.innerHTML = '<i class="ph ph-google-logo" aria-hidden="true"></i> Demo Google sign-in';
      } else if (type === 'onedrive') {
        modalTitle.innerHTML = '<i class="ph ph-windows-logo" aria-hidden="true"></i> Demo Microsoft sign-in';
      } else {
        modalTitle.innerHTML = '<i class="ph ph-dropbox-logo" aria-hidden="true"></i> Demo Dropbox sign-in';
      }
    }

    document.getElementById('oauth-step-1')?.style.setProperty('display', 'block');
    document.getElementById('oauth-step-3')?.style.setProperty('display', 'none');
    const errEl = document.getElementById('oauth-email-error');
    if (errEl) errEl.style.display = 'none';

    const emailInput = document.getElementById('oauth-email-input');
    if (emailInput && typeof authManager !== 'undefined' && authManager.currentUser) {
      emailInput.value = authManager.currentUser.email || '';
    }

    document.getElementById('oauth-modal')?.classList.add('active');
    setTimeout(() => emailInput?.focus(), 100);
  }

  _resetOAuthState() {
    this._oauthToken = null;
    this._oauthEmail = null;
    this._detectedUser = null;
    const label     = document.getElementById('oauth-popup-label');
    const statusEl  = document.getElementById('oauth-token-status');
    const tokenInp  = document.getElementById('provider-token-input');
    const userInp   = document.getElementById('provider-user-input');
    const type      = document.getElementById('provider-type-select')?.value;
    const names     = { gdrive: 'Google', dropbox: 'Dropbox', onedrive: 'Microsoft' };

    if (label) label.textContent = `Demo ${names[type] || 'Provider'} sign-in`;
    if (statusEl) statusEl.style.display = 'none';
    if (tokenInp) tokenInp.value = '';
    if (userInp) userInp.value = '';
  }

  renderProviders() {
    const container = document.getElementById('provider-cards-container');
    if (!container) return;

    const providers = storageEngine.getProviders();

    if (providers.length === 0) {
      container.innerHTML = `
        <div class="state-box" style="grid-column: 1 / -1;">
          <i class="ph ph-cloud-slash" aria-hidden="true"></i>
          <h2 class="state-box-title">No Demo Cloud Accounts Connected</h2>
          <p class="state-box-text">Connect a demo Google Drive, Dropbox, OneDrive, or AWS S3 account to preview files and storage quotas.</p>
          <button type="button" class="btn btn-primary" data-open-connect="true">
            <i class="ph ph-plug" aria-hidden="true"></i> Connect Demo Account
          </button>
        </div>
      `;
      this.renderAccountsTable();
      return;
    }

    container.innerHTML = providers.map(p => {
      const totalNum = parseFloat(p.totalStorageGB !== undefined ? p.totalStorageGB : (p.total_storage_gb || 0));
      const usedNum = parseFloat(p.usedStorageGB !== undefined ? p.usedStorageGB : (p.used_storage_gb || 0));
      const totalGB = totalNum.toFixed(1);
      const usedGB = usedNum.toFixed(2);
      const usagePct = totalNum > 0 ? Math.min(100, Math.round((usedNum / totalNum) * 100)) : 0;
      const user = escapeHtml(p.user || p.email || 'Demo Account');
      const fileCount = p.fileCount || p.file_count || 0;
      const filesText = fileCount ? ` • ${fileCount} demo files` : '';
      const safeId = escapeHtml(p.id);
      const safeName = escapeHtml(p.name);
      const safeIcon = sanitizeIconClass(p.icon);
      const safeStatus = escapeHtml(p.status || 'connected');

      return `
        <div class="provider-card">
          <div class="provider-card-top">
            <div class="provider-icon-box" aria-hidden="true">
              <i class="ph ${safeIcon}"></i>
            </div>
            <div class="provider-card-actions">
              <div class="status-badge ${safeStatus}">
                <span class="dot" aria-hidden="true"></span> ${safeStatus}
              </div>
              <button type="button" class="icon-btn btn-danger-outline delete-provider-btn" data-id="${safeId}" title="Disconnect ${safeName}" aria-label="Disconnect ${safeName}">
                <i class="ph ph-trash" aria-hidden="true"></i>
              </button>
            </div>
          </div>

          <div class="provider-info">
            <h3>${safeName}</h3>
            <p>${user}${filesText}</p>
          </div>

          <div class="progress-bar-container" role="progressbar" aria-valuenow="${usagePct}" aria-valuemin="0" aria-valuemax="100" aria-label="${safeName} storage usage">
            <div class="progress-bar-fill" style="width: ${usagePct}%;"></div>
          </div>

          <div class="provider-usage-meta">
            <span>${usedGB} GB used (${usagePct}%)</span>
            <span>${totalGB} GB (Demo)</span>
          </div>
        </div>
      `;
    }).join('');

    this.attachProviderDeleteListeners();
    this.renderAccountsTable();
  }

  attachProviderDeleteListeners() {
    document.querySelectorAll('.delete-provider-btn').forEach(btn => {
      const newBtn = btn.cloneNode(true);
      if (btn.parentNode) btn.parentNode.replaceChild(newBtn, btn);

      newBtn.addEventListener('click', async (e) => {
        const id = e.currentTarget.dataset.id;
        await storageEngine.deleteProvider(id);
        this.renderProviders();
        this.populateTransferSelects();
        ChartEngine.renderStorageDonutChart('storage-donut-chart', storageEngine.getProviders());
        ChartEngine.renderFileTypeBreakdown('file-type-breakdown-chart', storageEngine.getFiles());
        fileManager.render();
        this.updateHeaderStorageStats();
        this.showToast('Demo account disconnected.');
      });
    });
  }

  renderAccountsTable() {
    const tableBody = document.getElementById('accounts-table-body');
    if (!tableBody) return;

    const providers = storageEngine.getProviders();

    if (providers.length === 0) {
      tableBody.innerHTML = `
        <tr>
          <td colspan="6" style="padding: 24px;">
            <div class="state-box">
              <i class="ph ph-cloud-slash" aria-hidden="true"></i>
              <p class="state-box-title">No demo accounts linked</p>
              <p class="state-box-text">Click "Connect Cloud Account" to add a demo provider.</p>
            </div>
          </td>
        </tr>
      `;
      return;
    }

    tableBody.innerHTML = providers.map(p => {
      const totalNum = parseFloat(p.totalStorageGB !== undefined ? p.totalStorageGB : (p.total_storage_gb || 0));
      const usedNum = parseFloat(p.usedStorageGB !== undefined ? p.usedStorageGB : (p.used_storage_gb || 0));
      const totalGB = totalNum.toFixed(1);
      const usedGB = usedNum.toFixed(2);
      const user = escapeHtml(p.user || p.email || 'Demo Account');
      const fileCount = p.fileCount || p.file_count || 0;
      const safeId = escapeHtml(p.id);
      const safeName = escapeHtml(p.name);
      const safeIcon = sanitizeIconClass(p.icon);
      const safeRegion = escapeHtml(p.region || 'Browser Demo');
      const safeStatus = escapeHtml(p.status || 'connected');

      return `
        <tr>
          <td>
            <div style="display: flex; align-items: center; gap: 8px; font-weight: 600; color: var(--text-main);">
              <i class="ph ${safeIcon}" aria-hidden="true"></i>
              <span>${safeName}</span>
            </div>
            <div style="font-size: 0.75rem; color: var(--text-muted); margin-top: 2px;">
              ${fileCount} demo file${fileCount === 1 ? '' : 's'}
            </div>
          </td>
          <td>
            <div style="color: var(--text-main); font-weight: 500;">${user}</div>
            <div style="font-size: 0.75rem; color: var(--text-muted); margin-top: 2px;">Demo entry (localStorage)</div>
          </td>
          <td style="color: var(--text-muted);">${safeRegion}</td>
          <td style="color: var(--text-main); font-family: monospace;">${usedGB} GB / ${totalGB} GB</td>
          <td><span class="status-badge ${safeStatus}"><span class="dot" aria-hidden="true"></span> ${safeStatus}</span></td>
          <td style="text-align: right;">
            <button type="button" class="btn btn-danger-outline delete-provider-btn" data-id="${safeId}">
              <i class="ph ph-trash" aria-hidden="true"></i> Disconnect
            </button>
          </td>
        </tr>
      `;
    }).join('');

    this.attachProviderDeleteListeners();
  }

  async runAutoDetect() {
    const typeSelect = document.getElementById('provider-type-select');
    const tokenInput = document.getElementById('provider-token-input');
    const totalInput = document.getElementById('provider-storage-input');
    const usedInput = document.getElementById('provider-used-input');
    const statusText = document.getElementById('quota-status-text');

    if (!typeSelect || !totalInput || !usedInput) return;

    const type  = typeSelect.value;
    const token = this._oauthToken || (tokenInput ? tokenInput.value : '');

    if (statusText) statusText.textContent = 'Loading demo quota...';

    try {
      const quota = await cloudIntegrator.autoDetectQuota(type, { token });
      if (quota && quota.success) {
        totalInput.value = quota.totalStorageGB;
        usedInput.value = quota.usedStorageGB;
        if (statusText) statusText.textContent = `Demo Quota: ${quota.totalStorageGB} GB total (${quota.usedStorageGB} GB used)`;
      }
    } catch (err) {
      if (statusText) statusText.textContent = 'Demo Quota';
    }
  }

  updateHeaderStorageStats() {
    const providers = storageEngine.getProviders().filter(p => p.status === 'connected');
    const totalGB = providers.reduce((a, b) => a + (parseFloat(b.totalStorageGB) || 0), 0);
    const usedGB = providers.reduce((a, b) => a + (parseFloat(b.usedStorageGB) || 0), 0);
    const pct = totalGB > 0 ? Math.min(100, Math.round((usedGB / totalGB) * 100)) : 0;

    const fill = document.getElementById('sidebar-storage-fill');
    const text = document.getElementById('sidebar-storage-text');

    if (fill) fill.style.width = `${pct}%`;
    if (text) text.textContent = `${usedGB.toFixed(1)} GB of ${totalGB.toFixed(1)} GB used (Demo)`;
  }

  populateTransferSelects() {
    const fileSelect = document.getElementById('transfer-file-select');
    const sourceSelect = document.getElementById('transfer-source-select');
    const destSelect = document.getElementById('transfer-dest-select');

    if (!fileSelect || !sourceSelect || !destSelect) return;

    const files = storageEngine.getFiles().filter(f => f.type !== 'folder');
    const providers = storageEngine.getProviders().filter(p => p.status === 'connected');

    if (files.length === 0) {
      fileSelect.innerHTML = '<option value="">No files available to transfer</option>';
    } else {
      fileSelect.innerHTML = files.map(f => `<option value="${escapeHtml(f.id)}">${escapeHtml(f.name)} (${ChartEngine.formatBytes(f.sizeBytes)})</option>`).join('');
    }

    if (providers.length === 0) {
      const emptyOpt = '<option value="">No connected demo providers</option>';
      sourceSelect.innerHTML = emptyOpt;
      destSelect.innerHTML = emptyOpt;
    } else {
      const providerOptions = providers.map(p => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)}</option>`).join('');
      sourceSelect.innerHTML = providerOptions;
      destSelect.innerHTML = providerOptions;

      const firstFile = files[0];
      if (firstFile && providers.some(p => p.id === firstFile.providerId)) {
        sourceSelect.value = firstFile.providerId;
      }
      if (providers.length > 1) {
        const alt = providers.find(p => p.id !== sourceSelect.value);
        if (alt) destSelect.value = alt.id;
      }
    }
  }

  openShareModal(file) {
    const modal = document.getElementById('share-modal');
    const shareInput = document.getElementById('share-url-input');
    if (!modal || !shareInput) return;

    const shareUrl = `https://omnicloud.demo/share/${encodeURIComponent(file.id)}?demo=1`;
    shareInput.value = shareUrl;
    modal.classList.add('active');

    const copyBtn = document.getElementById('copy-share-url-btn');
    if (copyBtn) {
      copyBtn.onclick = () => {
        navigator.clipboard?.writeText(shareUrl);
        this.showToast('Demo placeholder link copied to clipboard.', 'success');
        modal.classList.remove('active');
      };
    }
  }

  async downloadFile(fileId) {
    const file = storageEngine.getFiles().find(f => f.id === fileId);
    if (!file) return;

    if (file.type === 'folder') {
      this.showToast('Folders cannot be downloaded directly. Select a file inside it.', 'warning');
      return;
    }

    this.showToast(`Preparing download for ${file.name}...`);

    const blob = await storageEngine.getFileBlob(fileId);
    if (blob) {
      const url = URL.createObjectURL(blob);
      const element = document.createElement('a');
      element.href = url;
      element.download = file.name;
      element.style.display = 'none';
      document.body.appendChild(element);
      element.click();
      document.body.removeChild(element);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return;
    }

    const safeDownloadUrl = sanitizeUrl(file.downloadUrl);
    if (safeDownloadUrl) {
      window.open(safeDownloadUrl, '_blank', 'noopener,noreferrer');
      return;
    }

    const element = document.createElement('a');
    element.setAttribute('href', 'data:text/plain;charset=utf-8,' + encodeURIComponent(`OmniCloud Demo Placeholder\nFile: ${file.name}\nSize: ${file.sizeBytes} bytes\nProvider: ${file.providerId}\nPath: ${file.path}`));
    element.setAttribute('download', `${file.name}.demo.txt`);
    element.style.display = 'none';
    document.body.appendChild(element);
    element.click();
    document.body.removeChild(element);
  }

  showToast(message, type = 'info') {
    const container = document.getElementById('toast-container');
    if (!container) return;

    const iconMap = {
      success: 'ph-check-circle',
      warning: 'ph-warning',
      error: 'ph-x-circle',
      info: 'ph-info'
    };

    const toast = document.createElement('div');
    toast.className = `toast toast--${type}`;
    toast.setAttribute('role', 'status');
    toast.innerHTML = `
      <i class="ph ${iconMap[type] || 'ph-info'}" aria-hidden="true"></i>
      <span>${escapeHtml(message)}</span>
    `;

    container.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateX(16px)';
      setTimeout(() => toast.remove(), 250);
    }, 3200);
  }
}

const app = new App();
document.addEventListener('DOMContentLoaded', () => app.init());
