/* ==========================================================================
   OmniCloud - Main Application Controller (Real OAuth Cloud Hub)
   ========================================================================== */

class App {
  constructor() {
    this.THEME_KEY = 'omnicloud_theme';
    this.currentTheme = this.resolveTheme();
    this._reconnectProviderId = null;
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

    if (window.matchMedia) {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      mq.addEventListener('change', (e) => {
        if (!localStorage.getItem(this.THEME_KEY)) {
          this.applyTheme(e.matches ? 'dark' : 'light');
        }
      });
    }

    await storageEngine.init();
    authManager.refreshFromProviders();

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

  openAddProviderModal(reconnectProviderId = null) {
    this._reconnectProviderId = reconnectProviderId;
    const modal = document.getElementById('add-provider-modal');
    if (!modal) return;

    const errEl = document.getElementById('connect-error-msg');
    if (errEl) errEl.style.display = 'none';

    if (reconnectProviderId) {
      const existing = storageEngine.getProvider(reconnectProviderId);
      if (existing) {
        const typeSelect = document.getElementById('provider-type-select');
        const labelInput = document.getElementById('provider-name-input');
        if (typeSelect) typeSelect.value = existing.type;
        if (labelInput) labelInput.value = existing.name;
      }
    }

    modal.classList.add('active');
    const type = document.getElementById('provider-type-select')?.value || 'gdrive';
    this._onProviderTypeChange(type);
  }

  handleAuthError(providerId, message) {
    storageEngine.updateProviderStatus(providerId, 'disconnected');
    this.renderProviders();
    this.showToast(message || 'Session expired. Please reconnect your account.', 'error');
  }

  async refreshProviderQuota(providerId) {
    const p = storageEngine.getProvider(providerId);
    const token = storageEngine.getValidToken(providerId);
    if (!p || !token) return;
    try {
      if (p.type === 'gdrive') {
        const quota = await cloudIntegrator.fetchGDriveQuota(token);
        storageEngine.updateProviderQuota(providerId, quota);
      }
    } catch (err) {
      if (err?.code === 'EXPIRED_TOKEN') {
        storageEngine.updateProviderStatus(providerId, 'disconnected');
      }
    }
  }

  bindGlobalEvents() {
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      document.getElementById('profile-dropdown')?.classList.remove('open');
      document.getElementById('user-profile-btn')?.setAttribute('aria-expanded', 'false');
      document.getElementById('win-sort-menu')?.classList.remove('show');
      document.getElementById('file-context-menu')?.classList.remove('show');
      document.querySelectorAll('.modal-overlay.active').forEach(m => m.classList.remove('active'));
    });

    document.querySelectorAll('.nav-item, .mobile-bottom-nav-item').forEach(item => {
      item.addEventListener('click', () => {
        this.switchView(item.dataset.view);
      });
    });

    const globalSearchInput = document.getElementById('global-search-input');
    if (globalSearchInput) {
      globalSearchInput.addEventListener('input', (e) => {
        const val = e.target.value;
        if (val.trim()) this.switchView('explorer');
        fileManager.setSearchQuery(val, false);
      });
    }

    document.getElementById('theme-toggle-btn')?.addEventListener('click', () => {
      const nextTheme = this.currentTheme === 'dark' ? 'light' : 'dark';
      localStorage.setItem(this.THEME_KEY, nextTheme);
      this.applyTheme(nextTheme);
    });

    document.getElementById('notifications-btn')?.addEventListener('click', () => {
      const providers = storageEngine.getProviders();
      const expired = providers.filter(p => p.status !== 'connected').length;
      if (expired > 0) {
        this.showToast(`${expired} account(s) need to be reconnected.`, 'warning');
      } else {
        this.showToast(`${providers.length} cloud account(s) connected.`);
      }
    });

    document.getElementById('connect-provider-btn')?.addEventListener('click', () => this.openAddProviderModal());
    document.getElementById('accounts-connect-btn')?.addEventListener('click', () => this.openAddProviderModal());

    document.getElementById('provider-cards-container')?.addEventListener('click', (e) => {
      if (e.target.closest('[data-open-connect]')) {
        this.openAddProviderModal();
      }
      const reconnectBtn = e.target.closest('[data-reconnect-id]');
      if (reconnectBtn) {
        this.reconnectProvider(reconnectBtn.dataset.reconnectId);
      }
    });

    document.getElementById('accounts-table-body')?.addEventListener('click', (e) => {
      const reconnectBtn = e.target.closest('[data-reconnect-id]');
      if (reconnectBtn) {
        this.reconnectProvider(reconnectBtn.dataset.reconnectId);
      }
    });

    document.getElementById('provider-type-select')?.addEventListener('change', (e) => {
      this._onProviderTypeChange(e.target.value);
    });

    document.getElementById('oauth-popup-btn')?.addEventListener('click', () => this._connectGoogleDrive());

    document.querySelectorAll('.modal-close, .modal-cancel').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.modal-overlay').forEach(m => m.classList.remove('active'));
      });
    });

    document.querySelectorAll('.modal-overlay').forEach(overlay => {
      overlay.addEventListener('click', (e) => {
        if (e.target === overlay) overlay.classList.remove('active');
      });
    });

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

  reconnectProvider(providerId) {
    const p = storageEngine.getProvider(providerId);
    if (!p) return;
    if (p.type === 'gdrive') {
      this._reconnectProviderId = providerId;
      this._connectGoogleDrive(p.email || '');
    } else {
      this.openAddProviderModal(providerId);
    }
  }

  _connectGoogleDrive(loginHint = '') {
    const btn = document.getElementById('oauth-popup-btn');
    const errEl = document.getElementById('connect-error-msg');
    const statusText = document.getElementById('oauth-popup-sublabel');
    if (errEl) errEl.style.display = 'none';
    if (btn) btn.disabled = true;
    if (statusText) statusText.textContent = 'Waiting for Google authorization...';

    googleDriveAuth.signIn(
      async (realToken, expiresAt) => {
        try {
          if (statusText) statusText.textContent = 'Fetching Google Drive quota & files...';
          const customLabel = document.getElementById('provider-name-input')?.value?.trim();
          const quota = await cloudIntegrator.fetchGDriveQuota(realToken);

          const existingByEmail = this._reconnectProviderId
            ? storageEngine.getProvider(this._reconnectProviderId)
            : storageEngine.getProviders().find(p => p.type === 'gdrive' && p.email === quota.user);

          const providerId = existingByEmail?.id || (`gdrive_${Date.now()}`);
          const files = await cloudIntegrator.fetchGDriveFiles(realToken, providerId);
          const now = new Date().toISOString();

          const providerRecord = {
            id: providerId,
            name: existingByEmail?.name || customLabel || `Google Drive (${quota.user})`,
            type: 'gdrive',
            icon: 'ph-google-logo',
            status: 'connected',
            user: quota.user,
            displayName: quota.displayName || quota.user,
            email: quota.user,
            totalStorageGB: quota.totalStorageGB,
            usedStorageGB: quota.usedStorageGB,
            unlimited: quota.unlimited,
            region: 'Google Drive',
            credentials: {
              token: realToken,
              expiresAt
            },
            connectedAt: existingByEmail?.connectedAt || now,
            lastSync: now,
            fileCount: files.length
          };

          storageEngine.addProvider(providerRecord);
          storageEngine.replaceProviderFiles(providerId, files);

          authManager.refreshFromProviders();
          this.renderProviders();
          this.populateTransferSelects();
          ChartEngine.renderStorageDonutChart('storage-donut-chart', storageEngine.getProviders());
          ChartEngine.renderFileTypeBreakdown('file-type-breakdown-chart', storageEngine.getFiles());
          fileManager.render();
          this.updateHeaderStorageStats();

          document.getElementById('add-provider-modal')?.classList.remove('active');
          this._reconnectProviderId = null;
          this.showToast(`Connected ${providerRecord.name} (${files.length} items loaded).`, 'success');
        } catch (err) {
          if (errEl) {
            errEl.textContent = err.message || 'Failed to load Google Drive account.';
            errEl.style.display = 'block';
          }
          this.showToast(err.message || 'Failed to load Google Drive account.', 'error');
        } finally {
          if (btn) btn.disabled = false;
          if (statusText) statusText.textContent = 'Uses official Google OAuth (no password stored)';
        }
      },
      (errMsg) => {
        if (btn) btn.disabled = false;
        if (statusText) statusText.textContent = 'Uses official Google OAuth (no password stored)';
        if (errEl) {
          errEl.textContent = errMsg || 'Google sign-in failed.';
          errEl.style.display = 'block';
        }
      },
      loginHint
    );
  }

  _onProviderTypeChange(type) {
    const nameInput = document.getElementById('provider-name-input');
    const popupLabel = document.getElementById('oauth-popup-label');
    const popupIcon = document.getElementById('oauth-popup-icon');
    if (type === 'gdrive') {
      if (nameInput && !this._reconnectProviderId) nameInput.value = 'Google Drive';
      if (popupLabel) popupLabel.textContent = 'Sign in with Google';
      if (popupIcon) popupIcon.className = 'ph ph-google-logo';
    }
  }

  updateThemeIcon() {
    const btn = document.getElementById('theme-toggle-btn');
    const icon = btn?.querySelector('i');
    if (icon) icon.className = this.currentTheme === 'dark' ? 'ph ph-sun' : 'ph ph-moon';
    if (btn) {
      const label = this.currentTheme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';
      btn.setAttribute('aria-label', label);
      btn.setAttribute('title', label);
    }
  }

  renderProviders() {
    const container = document.getElementById('provider-cards-container');
    if (!container) return;

    const providers = storageEngine.getProviders();

    if (providers.length === 0) {
      container.innerHTML = `
        <div class="state-box" style="grid-column: 1 / -1;">
          <i class="ph ph-cloud" aria-hidden="true"></i>
          <h2 class="state-box-title">No Cloud Accounts Connected</h2>
          <p class="state-box-text">Sign in with Google Drive to browse your real files, folders, and storage usage.</p>
          <button type="button" class="btn btn-primary" data-open-connect="true">
            <i class="ph ph-plug" aria-hidden="true"></i> Connect Google Drive
          </button>
        </div>
      `;
      this.renderAccountsTable();
      return;
    }

    container.innerHTML = providers.map(p => {
      const totalNum = parseFloat(p.totalStorageGB) || 0;
      const usedNum = parseFloat(p.usedStorageGB) || 0;
      const usagePct = totalNum > 0 ? Math.min(100, Math.round((usedNum / totalNum) * 100)) : 0;
      const user = escapeHtml(p.user || p.email || 'Cloud Account');
      const fileCount = p.fileCount || storageEngine.getFiles().filter(f => f.providerId === p.id).length;
      const safeId = escapeHtml(p.id);
      const safeName = escapeHtml(p.name);
      const safeIcon = sanitizeIconClass(p.icon);
      const safeStatus = p.status === 'connected' ? 'connected' : 'disconnected';
      const statusLabel = safeStatus === 'connected' ? 'Connected' : 'Expired';

      return `
        <div class="provider-card">
          <div class="provider-card-top">
            <div class="provider-icon-box" aria-hidden="true">
              <i class="ph ${safeIcon}"></i>
            </div>
            <div class="provider-card-actions">
              <div class="status-badge ${safeStatus}">
                <span class="dot" aria-hidden="true"></span> ${statusLabel}
              </div>
              <button type="button" class="icon-btn btn-danger-outline delete-provider-btn" data-id="${safeId}" title="Disconnect ${safeName}" aria-label="Disconnect ${safeName}">
                <i class="ph ph-trash" aria-hidden="true"></i>
              </button>
            </div>
          </div>

          <div class="provider-info">
            <h3>${safeName}</h3>
            <p>${user} • ${fileCount} items</p>
          </div>

          <div class="progress-bar-container" role="progressbar" aria-valuenow="${usagePct}" aria-valuemin="0" aria-valuemax="100" aria-label="${safeName} storage usage">
            <div class="progress-bar-fill" style="width: ${usagePct}%;"></div>
          </div>

          <div class="provider-usage-meta">
            <span>${usedNum.toFixed(2)} GB used${totalNum > 0 ? ` (${usagePct}%)` : ''}</span>
            <span>${p.unlimited ? 'Unlimited' : `${totalNum.toFixed(1)} GB`}</span>
          </div>

          ${safeStatus !== 'connected' ? `
            <button type="button" class="btn btn-primary w-100" data-reconnect-id="${safeId}">
              <i class="ph ph-arrows-clockwise" aria-hidden="true"></i> Reconnect
            </button>
          ` : ''}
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

      newBtn.addEventListener('click', (e) => {
        const id = e.currentTarget.dataset.id;
        const p = storageEngine.getProvider(id);
        if (!confirm(`Disconnect "${p?.name || 'this account'}" from OmniCloud? (Your cloud files will not be deleted.)`)) return;
        storageEngine.deleteProvider(id);
        authManager.refreshFromProviders();
        this.renderProviders();
        this.populateTransferSelects();
        ChartEngine.renderStorageDonutChart('storage-donut-chart', storageEngine.getProviders());
        ChartEngine.renderFileTypeBreakdown('file-type-breakdown-chart', storageEngine.getFiles());
        fileManager.render();
        this.updateHeaderStorageStats();
        this.showToast('Account disconnected.');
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
              <p class="state-box-title">No cloud accounts connected</p>
              <p class="state-box-text">Click "Connect Cloud Account" to sign in with Google Drive.</p>
            </div>
          </td>
        </tr>
      `;
      return;
    }

    tableBody.innerHTML = providers.map(p => {
      const totalNum = parseFloat(p.totalStorageGB) || 0;
      const usedNum = parseFloat(p.usedStorageGB) || 0;
      const user = escapeHtml(p.user || p.email || 'Account');
      const fileCount = storageEngine.getFiles().filter(f => f.providerId === p.id).length;
      const safeId = escapeHtml(p.id);
      const safeName = escapeHtml(p.name);
      const safeIcon = sanitizeIconClass(p.icon);
      const safeRegion = escapeHtml(p.region || 'Cloud');
      const safeStatus = p.status === 'connected' ? 'connected' : 'disconnected';
      const statusLabel = safeStatus === 'connected' ? 'Connected' : 'Expired';

      return `
        <tr>
          <td>
            <div style="display: flex; align-items: center; gap: 8px; font-weight: 600; color: var(--text-main);">
              <i class="ph ${safeIcon}" aria-hidden="true"></i>
              <span>${safeName}</span>
            </div>
            <div style="font-size: 0.75rem; color: var(--text-muted); margin-top: 2px;">
              ${fileCount} item${fileCount === 1 ? '' : 's'}
            </div>
          </td>
          <td>
            <div style="color: var(--text-main); font-weight: 500;">${user}</div>
            <div style="font-size: 0.75rem; color: var(--text-muted); margin-top: 2px;">OAuth token in browser</div>
          </td>
          <td style="color: var(--text-muted);">${safeRegion}</td>
          <td style="color: var(--text-main); font-family: monospace;">${usedNum.toFixed(2)} GB / ${p.unlimited ? 'Unlimited' : `${totalNum.toFixed(1)} GB`}</td>
          <td><span class="status-badge ${safeStatus}"><span class="dot" aria-hidden="true"></span> ${statusLabel}</span></td>
          <td style="text-align: right;">
            <div style="display: inline-flex; gap: 8px;">
              ${safeStatus !== 'connected' ? `
                <button type="button" class="btn btn-primary" data-reconnect-id="${safeId}">Reconnect</button>
              ` : ''}
              <button type="button" class="btn btn-danger-outline delete-provider-btn" data-id="${safeId}">
                <i class="ph ph-trash" aria-hidden="true"></i> Disconnect
              </button>
            </div>
          </td>
        </tr>
      `;
    }).join('');

    this.attachProviderDeleteListeners();
  }

  updateHeaderStorageStats() {
    const providers = storageEngine.getProviders();
    const totalGB = providers.reduce((a, b) => a + (parseFloat(b.totalStorageGB) || 0), 0);
    const usedGB = providers.reduce((a, b) => a + (parseFloat(b.usedStorageGB) || 0), 0);
    const pct = totalGB > 0 ? Math.min(100, Math.round((usedGB / totalGB) * 100)) : 0;

    const fill = document.getElementById('sidebar-storage-fill');
    const text = document.getElementById('sidebar-storage-text');

    if (fill) fill.style.width = `${pct}%`;
    if (text) text.textContent = providers.length ? `${usedGB.toFixed(2)} GB of ${totalGB.toFixed(1)} GB used` : 'No account connected';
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
      const emptyOpt = '<option value="">No connected accounts</option>';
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

  async openShareModal(file) {
    const modal = document.getElementById('share-modal');
    const shareInput = document.getElementById('share-url-input');
    const copyBtn = document.getElementById('copy-share-url-btn');
    if (!modal || !shareInput) return;

    const token = storageEngine.getValidToken(file.providerId);
    if (!token) {
      this.handleAuthError(file.providerId, 'Google Drive login expired. Reconnect to create a share link.');
      return;
    }

    shareInput.value = 'Creating Google Drive share link...';
    if (copyBtn) copyBtn.disabled = true;
    modal.classList.add('active');

    try {
      const link = await cloudIntegrator.shareGDriveFile(token, file.driveId);
      storageEngine.updateFile(file.id, { webViewLink: link });
      shareInput.value = link;
      if (copyBtn) {
        copyBtn.disabled = false;
        copyBtn.onclick = () => {
          navigator.clipboard?.writeText(link);
          this.showToast('Google Drive share link copied to clipboard.', 'success');
          modal.classList.remove('active');
        };
      }
    } catch (err) {
      modal.classList.remove('active');
      if (err?.code === 'EXPIRED_TOKEN') this.handleAuthError(file.providerId, err.message);
      else this.showToast(err.message || 'Could not create share link.', 'error');
    }
  }

  async downloadFile(fileId) {
    const file = fileManager._findAnyFile(fileId);
    if (!file) return;

    if (file.type === 'folder') {
      this.showToast('Folders cannot be downloaded directly. Select a file inside it.', 'warning');
      return;
    }

    const token = storageEngine.getValidToken(file.providerId);
    if (!token) {
      this.handleAuthError(file.providerId, 'Google Drive login expired. Reconnect to download files.');
      return;
    }

    this.showToast(`Downloading "${file.name}" from Google Drive...`);

    try {
      const { blob, filename } = await cloudIntegrator.downloadGDriveFile(token, file);
      const url = URL.createObjectURL(blob);
      const element = document.createElement('a');
      element.href = url;
      element.download = filename || file.name;
      element.style.display = 'none';
      document.body.appendChild(element);
      element.click();
      document.body.removeChild(element);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      this.showToast(`Downloaded "${filename || file.name}".`, 'success');
    } catch (err) {
      if (err?.code === 'EXPIRED_TOKEN') this.handleAuthError(file.providerId, err.message);
      else this.showToast(err.message || `Could not download "${file.name}".`, 'error');
    }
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
    }, 3500);
  }
}

const app = new App();
document.addEventListener('DOMContentLoaded', () => app.init());
