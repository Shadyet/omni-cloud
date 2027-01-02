/* ==========================================================================
   OmniCloud - Real Cloud File Explorer (Stage 1: Google Drive)
   ========================================================================== */

class FileManager {
  constructor() {
    this.currentViewMode = 'grid'; // 'grid' | 'details' | 'tiles'
    this.currentProviderFilter = 'all';
    this.currentTypeFilter = 'all';
    this.currentSearchQuery = '';
    this.currentPath = '/';
    this.selectedFileIds = new Set();
    this.clipboard = null; // { action: 'cut' | 'copy', fileIds: [] }
    this.pathHistory = ['/'];
    this.historyIndex = 0;
    this.sortField = 'name';
    this.sortOrder = 'asc';
    this.activeContextMenuFile = null;
    this._renameTargetId = null;
    this._searchDebounce = null;
    this._remoteSearchResults = null;
    this._isBusy = false;
  }

  init() {
    this.bindEvents();
    this.bindKeyboardShortcuts();
    this.render();
  }

  /* ── Helpers ──────────────────────────────────────────── */

  _getTargetProviderId() {
    if (this.currentProviderFilter !== 'all') return this.currentProviderFilter;
    const connected = storageEngine.getProviders().filter(p => p.status === 'connected');
    return connected[0]?.id || storageEngine.getProviders()[0]?.id || null;
  }

  _getCurrentParentDriveId(providerId) {
    if (this.currentPath === '/') return 'root';
    const files = storageEngine.getFiles();
    const folder = files.find(f => {
      if (f.providerId !== providerId || f.type !== 'folder') return false;
      const base = (f.path || '/').endsWith('/') ? (f.path || '/') : (f.path + '/');
      return `${base}${f.name}/` === this.currentPath;
    });
    return folder?.driveId || 'root';
  }

  _requireValidToken(providerId) {
    const token = storageEngine.getValidToken(providerId);
    if (!token) {
      if (typeof app !== 'undefined') {
        app.handleAuthError(providerId, 'Google Drive session expired. Please reconnect your account.');
      }
      return null;
    }
    return token;
  }

  _handleCloudError(err, providerId) {
    if (err?.code === 'EXPIRED_TOKEN') {
      if (typeof app !== 'undefined') app.handleAuthError(providerId, err.message);
      return;
    }
    if (typeof app !== 'undefined') {
      app.showToast(err?.message || 'Cloud operation failed.', 'error');
    }
  }

  /* ── Event Bindings ───────────────────────────────────── */

  bindEvents() {
    document.querySelectorAll('.win-view-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.win-view-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        this.currentViewMode = btn.dataset.view;
        this.render();
      });
    });

    document.getElementById('win-btn-back')?.addEventListener('click', () => this.navigateBack());
    document.getElementById('win-btn-forward')?.addEventListener('click', () => this.navigateForward());
    document.getElementById('win-btn-up')?.addEventListener('click', () => this.navigateUp());
    document.getElementById('win-btn-refresh')?.addEventListener('click', () => this.refreshFromCloud());

    document.getElementById('win-breadcrumbs')?.addEventListener('click', (e) => {
      const crumb = e.target.closest('[data-path]');
      if (crumb) this.goToBreadcrumb(crumb.dataset.path);
    });

    document.getElementById('win-btn-copy-path')?.addEventListener('click', () => {
      navigator.clipboard?.writeText(this.currentPath);
      if (typeof app !== 'undefined') app.showToast(`Copied path: ${this.currentPath}`);
    });

    const searchInput = document.getElementById('win-search-input');
    const searchClear = document.getElementById('win-search-clear');
    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        this.setSearchQuery(e.target.value, true);
      });
    }
    if (searchClear) {
      searchClear.addEventListener('click', () => {
        this.setSearchQuery('', true);
      });
    }

    const sortBtn = document.getElementById('win-sort-dropdown-btn');
    const sortMenu = document.getElementById('win-sort-menu');
    if (sortBtn && sortMenu) {
      sortBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const isOpen = sortMenu.classList.toggle('show');
        sortBtn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
      });

      sortMenu.querySelectorAll('.win-dropdown-item').forEach(item => {
        item.addEventListener('click', (e) => {
          e.stopPropagation();
          if (item.dataset.sort) {
            this.sortField = item.dataset.sort;
            sortMenu.querySelectorAll('[data-sort]').forEach(i => i.classList.remove('active'));
            item.classList.add('active');
            const label = document.getElementById('win-sort-label');
            if (label) label.textContent = `Sort: ${item.textContent}`;
          }
          if (item.dataset.order) {
            this.sortOrder = item.dataset.order;
            sortMenu.querySelectorAll('[data-order]').forEach(i => i.classList.remove('active'));
            item.classList.add('active');
          }
          sortMenu.classList.remove('show');
          sortBtn.setAttribute('aria-expanded', 'false');
          this.render();
        });
      });
    }

    document.addEventListener('click', () => {
      sortMenu?.classList.remove('show');
      sortBtn?.setAttribute('aria-expanded', 'false');
      document.getElementById('file-context-menu')?.classList.remove('show');
    });

    const navTree = document.getElementById('win-nav-tree-pane');
    if (navTree) {
      navTree.addEventListener('click', (e) => {
        const node = e.target.closest('.win-tree-node');
        if (!node) return;

        navTree.querySelectorAll('.win-tree-node').forEach(n => n.classList.remove('active'));
        node.classList.add('active');

        this.currentProviderFilter = node.dataset.provider || 'all';
        this.currentTypeFilter = node.dataset.type || 'all';
        this.currentPath = node.dataset.path || '/';
        this.pushHistory(this.currentPath);

        this.selectedFileIds.clear();
        this.updateActionRibbonState();
        this.render();
      });
    }

    document.getElementById('win-btn-new-folder')?.addEventListener('click', () => this.openNewFolderModal());
    document.getElementById('win-btn-cut')?.addEventListener('click', () => this.cutSelected());
    document.getElementById('win-btn-copy')?.addEventListener('click', () => this.copySelected());
    document.getElementById('win-btn-paste')?.addEventListener('click', () => this.pasteClipboard());
    document.getElementById('win-btn-rename')?.addEventListener('click', () => this.renameSelectedPrompt());
    document.getElementById('win-btn-delete')?.addEventListener('click', () => this.deleteSelected());
    document.getElementById('win-btn-star')?.addEventListener('click', () => this.toggleStarSelected());
    document.getElementById('win-btn-download')?.addEventListener('click', () => this.downloadSelected());
    document.getElementById('win-btn-properties')?.addEventListener('click', () => this.openPropertiesModal());

    // Create Folder on Cloud Provider
    const newFolderInput = document.getElementById('win-new-folder-name');
    const createFolderBtn = document.getElementById('win-create-folder-submit-btn');
    const submitNewFolder = async () => {
      const folderName = newFolderInput ? newFolderInput.value.trim() : '';
      if (!folderName) return;
      const providerId = this._getTargetProviderId();
      if (!providerId) {
        app?.showToast('Connect a Google Drive account first.', 'warning');
        return;
      }
      const token = this._requireValidToken(providerId);
      if (!token) return;

      if (createFolderBtn) createFolderBtn.disabled = true;
      try {
        const parentDriveId = this._getCurrentParentDriveId(providerId);
        const created = await cloudIntegrator.createGDriveFolder(token, folderName, parentDriveId, providerId, this.currentPath);
        storageEngine.addFile(created);
        document.getElementById('win-new-folder-modal')?.classList.remove('active');
        app?.showToast(`Created folder: ${folderName}`, 'success');
        this.render();
      } catch (err) {
        this._handleCloudError(err, providerId);
      } finally {
        if (createFolderBtn) createFolderBtn.disabled = false;
      }
    };
    createFolderBtn?.addEventListener('click', submitNewFolder);
    newFolderInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        submitNewFolder();
      }
    });

    // Rename on Cloud Provider
    const renameInput = document.getElementById('win-rename-input');
    const renameSubmitBtn = document.getElementById('win-rename-submit-btn');
    const submitRename = async () => {
      const errEl = document.getElementById('win-rename-error');
      const newName = renameInput ? renameInput.value.trim() : '';
      if (!newName) {
        if (errEl) {
          errEl.textContent = 'Please enter a valid name.';
          errEl.style.display = 'block';
        }
        renameInput?.focus();
        return;
      }
      if (errEl) errEl.style.display = 'none';

      const targetFile = storageEngine.getFiles().find(f => f.id === this._renameTargetId);
      if (!targetFile) return;
      if (newName === targetFile.name) {
        document.getElementById('win-rename-modal')?.classList.remove('active');
        return;
      }

      const token = this._requireValidToken(targetFile.providerId);
      if (!token) return;

      if (renameSubmitBtn) renameSubmitBtn.disabled = true;
      try {
        await cloudIntegrator.renameGDriveFile(token, targetFile.driveId, newName);
        storageEngine.renameFile(targetFile.id, newName);
        document.getElementById('win-rename-modal')?.classList.remove('active');
        app?.populateTransferSelects();
        app?.showToast(`Renamed to: ${newName}`, 'success');
        this.render();
      } catch (err) {
        if (errEl) {
          errEl.textContent = err.message || 'Rename failed.';
          errEl.style.display = 'block';
        }
        this._handleCloudError(err, targetFile.providerId);
      } finally {
        if (renameSubmitBtn) renameSubmitBtn.disabled = false;
      }
    };
    renameSubmitBtn?.addEventListener('click', submitRename);
    renameInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        submitRename();
      }
    });

    // Properties Modal Tabs & Save
    document.querySelectorAll('.win-prop-tab').forEach(tab => {
      tab.addEventListener('click', () => {
        document.querySelectorAll('.win-prop-tab').forEach(t => t.classList.remove('active'));
        document.querySelectorAll('.win-prop-tab-content').forEach(c => { c.classList.remove('active'); c.style.display = 'none'; });
        tab.classList.add('active');
        const content = document.getElementById(`prop-tab-${tab.dataset.tab}`);
        if (content) { content.classList.add('active'); content.style.display = 'block'; }
      });
    });

    document.getElementById('prop-save-btn')?.addEventListener('click', async () => {
      if (this.activeContextMenuFile) {
        const file = this.activeContextMenuFile;
        const newName = document.getElementById('prop-input-name')?.value.trim();
        if (newName && newName !== file.name) {
          const token = this._requireValidToken(file.providerId);
          if (!token) return;
          try {
            await cloudIntegrator.renameGDriveFile(token, file.driveId, newName);
            storageEngine.renameFile(file.id, newName);
            app?.populateTransferSelects();
            app?.showToast(`Renamed to: ${newName}`, 'success');
            this.render();
          } catch (err) {
            this._handleCloudError(err, file.providerId);
            return;
          }
        }
      }
      document.getElementById('win-properties-modal')?.classList.remove('active');
    });

    const fileUploadInput = document.getElementById('real-file-input');
    if (fileUploadInput) {
      fileUploadInput.addEventListener('change', (e) => {
        this.handleFileUpload(e.target.files);
        e.target.value = '';
      });
    }

    const dropZone = document.getElementById('upload-drop-zone');
    if (dropZone) {
      dropZone.addEventListener('click', () => document.getElementById('real-file-input')?.click());
      dropZone.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          document.getElementById('real-file-input')?.click();
        }
      });
      dropZone.addEventListener('dragover', (e) => { e.preventDefault(); dropZone.classList.add('drag-over'); });
      dropZone.addEventListener('dragleave', () => { dropZone.classList.remove('drag-over'); });
      dropZone.addEventListener('drop', (e) => {
        e.preventDefault();
        dropZone.classList.remove('drag-over');
        if (e.dataTransfer.files?.length) {
          this.handleFileUpload(e.dataTransfer.files);
        }
      });
    }

    document.getElementById('files-container')?.addEventListener('click', (e) => {
      const th = e.target.closest('th[data-sort]');
      if (th) this.setSort(th.dataset.sort);
    });
  }

  async refreshFromCloud() {
    const providers = storageEngine.getProviders().filter(p => p.status === 'connected');
    if (providers.length === 0) {
      app?.showToast('Connect a Google Drive account first.', 'warning');
      return;
    }

    this._isBusy = true;
    this.render();
    let refreshed = 0;

    for (const p of providers) {
      const token = this._requireValidToken(p.id);
      if (!token) continue;
      try {
        const [quota, files] = await Promise.all([
          cloudIntegrator.fetchGDriveQuota(token),
          cloudIntegrator.fetchGDriveFiles(token, p.id)
        ]);
        quota.fileCount = files.length;
        storageEngine.updateProviderQuota(p.id, quota);
        storageEngine.updateProviderStatus(p.id, 'connected');
        storageEngine.replaceProviderFiles(p.id, files);
        refreshed++;
      } catch (err) {
        this._handleCloudError(err, p.id);
      }
    }

    this._isBusy = false;
    app?.renderProviders();
    app?.populateTransferSelects();
    app?.updateHeaderStorageStats();
    ChartEngine.renderStorageDonutChart('storage-donut-chart', storageEngine.getProviders());
    ChartEngine.renderFileTypeBreakdown('file-type-breakdown-chart', storageEngine.getFiles());
    this.render();
    if (refreshed > 0) app?.showToast('Synced latest files from Google Drive.', 'success');
  }

  setSearchQuery(query, syncGlobal = false) {
    this.currentSearchQuery = (query || '').toLowerCase().trim();
    const winSearch = document.getElementById('win-search-input');
    const searchClear = document.getElementById('win-search-clear');
    const globalSearch = document.getElementById('global-search-input');

    if (winSearch && winSearch.value !== query) winSearch.value = query;
    if (syncGlobal && globalSearch && globalSearch.value !== query) globalSearch.value = query;
    if (searchClear) searchClear.style.display = this.currentSearchQuery ? 'flex' : 'none';

    clearTimeout(this._searchDebounce);
    if (!this.currentSearchQuery) {
      this._remoteSearchResults = null;
      this.render();
      return;
    }

    // Immediate local cache filter while debouncing live Google Drive search
    this.render();

    if (this.currentSearchQuery.length >= 2) {
      this._searchDebounce = setTimeout(async () => {
        const targetProviders = this.currentProviderFilter === 'all'
          ? storageEngine.getProviders().filter(p => p.status === 'connected')
          : storageEngine.getProviders().filter(p => p.id === this.currentProviderFilter && p.status === 'connected');

        if (!targetProviders.length) return;
        const collected = [];
        for (const p of targetProviders) {
          const token = storageEngine.getValidToken(p.id);
          if (!token) continue;
          try {
            const hits = await cloudIntegrator.searchGDriveFiles(token, this.currentSearchQuery, p.id);
            collected.push(...hits);
          } catch (err) {
            this._handleCloudError(err, p.id);
          }
        }
        if (this.currentSearchQuery) {
          this._remoteSearchResults = collected;
          this.render();
        }
      }, 300);
    }
  }

  /* ── Keyboard Shortcuts ──────────────────────────────── */

  bindKeyboardShortcuts() {
    window.addEventListener('keydown', (e) => {
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) {
        if (e.key === 'Escape') document.activeElement.blur();
        return;
      }

      const explorerPanel = document.getElementById('panel-explorer');
      if (!explorerPanel || !explorerPanel.classList.contains('active')) return;

      if (e.key === 'F2') {
        e.preventDefault();
        this.renameSelectedPrompt();
      } else if (e.key === 'Delete' || (e.key === 'Backspace' && !e.altKey)) {
        e.preventDefault();
        this.deleteSelected();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        this.selectAll();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') {
        e.preventDefault();
        this.copySelected();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'x') {
        e.preventDefault();
        this.cutSelected();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') {
        e.preventDefault();
        this.pasteClipboard();
      } else if (e.altKey && e.key === 'Enter') {
        e.preventDefault();
        this.openPropertiesModal();
      } else if (e.altKey && e.key === 'ArrowLeft') {
        e.preventDefault();
        this.navigateBack();
      } else if (e.altKey && e.key === 'ArrowRight') {
        e.preventDefault();
        this.navigateForward();
      } else if (e.altKey && e.key === 'ArrowUp') {
        e.preventDefault();
        this.navigateUp();
      } else if (e.key === 'Enter' && this.selectedFileIds.size === 1) {
        e.preventDefault();
        const fileId = Array.from(this.selectedFileIds)[0];
        const file = this._findAnyFile(fileId);
        if (file) {
          if (file.type === 'folder') this.navigateToFolder(file);
          else this.openPreviewModal(file);
        }
      }
    });
  }

  _findAnyFile(fileId) {
    return storageEngine.getFiles().find(f => f.id === fileId)
      || (this._remoteSearchResults || []).find(f => f.id === fileId)
      || null;
  }

  /* ── Navigation & Path Management ────────────────────── */

  pushHistory(path) {
    if (this.pathHistory[this.historyIndex] !== path) {
      this.pathHistory = this.pathHistory.slice(0, this.historyIndex + 1);
      this.pathHistory.push(path);
      this.historyIndex = this.pathHistory.length - 1;
    }
    this.updateNavButtons();
  }

  navigateBack() {
    if (this.historyIndex > 0) {
      this.historyIndex--;
      this.currentPath = this.pathHistory[this.historyIndex];
      this.updateNavButtons();
      this.render();
    }
  }

  navigateForward() {
    if (this.historyIndex < this.pathHistory.length - 1) {
      this.historyIndex++;
      this.currentPath = this.pathHistory[this.historyIndex];
      this.updateNavButtons();
      this.render();
    }
  }

  navigateUp() {
    if (this.currentPath !== '/') {
      const parts = this.currentPath.split('/').filter(Boolean);
      parts.pop();
      this.currentPath = parts.length ? '/' + parts.join('/') + '/' : '/';
      this.pushHistory(this.currentPath);
      this.render();
    }
  }

  navigateToFolder(folderFile) {
    if (this.currentSearchQuery) {
      this.currentSearchQuery = '';
      this._remoteSearchResults = null;
      const winSearch = document.getElementById('win-search-input');
      const globalSearch = document.getElementById('global-search-input');
      const searchClear = document.getElementById('win-search-clear');
      if (winSearch) winSearch.value = '';
      if (globalSearch) globalSearch.value = '';
      if (searchClear) searchClear.style.display = 'none';
    }
    let parentPath = folderFile.path || '/';
    if (!parentPath.endsWith('/')) parentPath += '/';
    const nextPath = `${parentPath === '/' ? '/' : parentPath}${folderFile.name}/`;
    this.currentPath = nextPath;
    this.pushHistory(nextPath);
    this.selectedFileIds.clear();
    this.render();
  }

  updateNavButtons() {
    const btnBack = document.getElementById('win-btn-back');
    const btnForward = document.getElementById('win-btn-forward');
    const btnUp = document.getElementById('win-btn-up');

    if (btnBack) btnBack.disabled = this.historyIndex <= 0;
    if (btnForward) btnForward.disabled = this.historyIndex >= this.pathHistory.length - 1;
    if (btnUp) btnUp.disabled = this.currentPath === '/';
  }

  updateBreadcrumbs() {
    const container = document.getElementById('win-breadcrumbs');
    if (!container) return;

    const parts = this.currentPath.split('/').filter(Boolean);
    let html = `<button type="button" class="win-breadcrumb-item ${this.currentPath === '/' ? 'active' : ''}" data-path="/"><i class="ph ph-cloud" aria-hidden="true"></i> All Drives</button>`;

    let accumulatedPath = '/';
    parts.forEach((part, index) => {
      accumulatedPath += part + '/';
      const isLast = index === parts.length - 1;
      html += `<span class="win-breadcrumb-sep" aria-hidden="true">›</span>
               <button type="button" class="win-breadcrumb-item ${isLast ? 'active' : ''}" data-path="${escapeHtml(accumulatedPath)}">${escapeHtml(part)}</button>`;
    });

    container.innerHTML = html;
  }

  goToBreadcrumb(path) {
    this.currentPath = path;
    this.pushHistory(path);
    this.selectedFileIds.clear();
    this.render();
  }

  /* ── File Filtering & Sorting ────────────────────────── */

  getFilteredAndSortedFiles() {
    let files = storageEngine.getFiles();

    if (this.currentSearchQuery && Array.isArray(this._remoteSearchResults)) {
      const merged = new Map();
      files.forEach(f => merged.set(f.id, f));
      this._remoteSearchResults.forEach(f => {
        if (!merged.has(f.id)) merged.set(f.id, f);
      });
      files = Array.from(merged.values());
    }

    if (this.currentProviderFilter !== 'all') {
      files = files.filter(f => f.providerId === this.currentProviderFilter);
    }

    if (this.currentTypeFilter !== 'all') {
      if (this.currentTypeFilter === 'starred') {
        files = files.filter(f => f.starred);
      } else {
        files = files.filter(f => f.type === this.currentTypeFilter);
      }
    }

    if (this.currentSearchQuery) {
      files = files.filter(f => (f.name || '').toLowerCase().includes(this.currentSearchQuery));
    }

    if (!this.currentSearchQuery && this.currentTypeFilter === 'all') {
      const cur = this.currentPath.endsWith('/') ? this.currentPath : (this.currentPath + '/');
      files = files.filter(f => {
        const p = (f.path || '/').endsWith('/') ? (f.path || '/') : ((f.path || '/') + '/');
        return p === cur;
      });
    }

    files.sort((a, b) => {
      const aIsFolder = a.type === 'folder' ? 1 : 0;
      const bIsFolder = b.type === 'folder' ? 1 : 0;
      if (aIsFolder !== bIsFolder) return bIsFolder - aIsFolder;

      let valA, valB;
      if (this.sortField === 'name') {
        valA = (a.name || '').toLowerCase();
        valB = (b.name || '').toLowerCase();
      } else if (this.sortField === 'date') {
        valA = new Date(a.lastModified || 0).getTime();
        valB = new Date(b.lastModified || 0).getTime();
      } else if (this.sortField === 'size') {
        valA = a.sizeBytes || 0;
        valB = b.sizeBytes || 0;
      } else {
        valA = a.type || '';
        valB = b.type || '';
      }

      if (valA < valB) return this.sortOrder === 'asc' ? -1 : 1;
      if (valA > valB) return this.sortOrder === 'asc' ? 1 : -1;
      return 0;
    });

    return files;
  }

  /* ── Selection & Action States ────────────────────────── */

  selectFile(fileId, isMulti = false) {
    if (isMulti) {
      if (this.selectedFileIds.has(fileId)) this.selectedFileIds.delete(fileId);
      else this.selectedFileIds.add(fileId);
    } else {
      this.selectedFileIds.clear();
      this.selectedFileIds.add(fileId);
    }

    this.activeContextMenuFile = this._findAnyFile(fileId);
    this.updateActionRibbonState();
    this.updateStatusBar();
    this.highlightSelectedElements();
  }

  selectAll() {
    const files = this.getFilteredAndSortedFiles();
    this.selectedFileIds.clear();
    files.forEach(f => this.selectedFileIds.add(f.id));
    this.updateActionRibbonState();
    this.updateStatusBar();
    this.highlightSelectedElements();
  }

  highlightSelectedElements() {
    document.querySelectorAll('.win-file-item, .win-files-table tbody tr, .win-tile-item').forEach(el => {
      const id = el.dataset.fileId;
      if (this.selectedFileIds.has(id)) el.classList.add('selected');
      else el.classList.remove('selected');
    });
  }

  updateActionRibbonState() {
    const count = this.selectedFileIds.size;
    const hasSelection = count > 0;
    const singleSelection = count === 1;

    const btnCut = document.getElementById('win-btn-cut');
    const btnCopy = document.getElementById('win-btn-copy');
    const btnPaste = document.getElementById('win-btn-paste');
    const btnRename = document.getElementById('win-btn-rename');
    const btnDelete = document.getElementById('win-btn-delete');
    const btnStar = document.getElementById('win-btn-star');
    const btnDownload = document.getElementById('win-btn-download');
    const btnProp = document.getElementById('win-btn-properties');

    if (btnCut) btnCut.disabled = !hasSelection;
    if (btnCopy) btnCopy.disabled = !hasSelection;
    if (btnPaste) btnPaste.disabled = !this.clipboard;
    if (btnRename) btnRename.disabled = !singleSelection;
    if (btnDelete) btnDelete.disabled = !hasSelection;
    if (btnStar) btnStar.disabled = !hasSelection;
    if (btnDownload) btnDownload.disabled = !hasSelection;
    if (btnProp) btnProp.disabled = !singleSelection;
  }

  updateStatusBar() {
    const files = this.getFilteredAndSortedFiles();
    const countEl = document.getElementById('win-status-item-count');
    const selectedEl = document.getElementById('win-status-selected-count');
    const storageEl = document.getElementById('win-status-storage-info');

    if (countEl) countEl.innerHTML = `<i class="ph ph-files" aria-hidden="true"></i> ${files.length} item${files.length === 1 ? '' : 's'}`;

    if (selectedEl) {
      if (this.selectedFileIds.size > 0) {
        let totalBytes = 0;
        files.filter(f => this.selectedFileIds.has(f.id)).forEach(f => totalBytes += (f.sizeBytes || 0));
        selectedEl.style.display = 'inline-flex';
        selectedEl.innerHTML = `<i class="ph ph-check-square" aria-hidden="true"></i> ${this.selectedFileIds.size} selected (${this.formatBytes(totalBytes)})`;
      } else {
        selectedEl.style.display = 'none';
      }
    }

    if (storageEl) {
      const providers = storageEngine.getProviders();
      let totalGB = 0, usedGB = 0;
      providers.forEach(p => {
        totalGB += parseFloat(p.totalStorageGB) || 0;
        usedGB += parseFloat(p.usedStorageGB) || 0;
      });
      storageEl.innerHTML = `<i class="ph ph-hard-drive" aria-hidden="true"></i> ${usedGB.toFixed(2)} GB used / ${totalGB.toFixed(1)} GB total`;
    }
  }

  /* ── File Operations ─────────────────────────────────── */

  cutSelected() {
    if (this.selectedFileIds.size === 0) return;
    this.clipboard = { action: 'cut', fileIds: Array.from(this.selectedFileIds) };
    this.updateActionRibbonState();
    app?.showToast(`Cut ${this.selectedFileIds.size} item(s). Open a destination folder and click Paste.`);
  }

  copySelected() {
    if (this.selectedFileIds.size === 0) return;
    this.clipboard = { action: 'copy', fileIds: Array.from(this.selectedFileIds) };
    this.updateActionRibbonState();
    app?.showToast(`Copied ${this.selectedFileIds.size} item(s). Open a destination folder or provider and click Paste.`);
  }

  async pasteClipboard() {
    if (!this.clipboard || !this.clipboard.fileIds?.length) return;
    const destProviderId = this._getTargetProviderId();
    if (!destProviderId) {
      app?.showToast('Connect a cloud account first.', 'warning');
      return;
    }

    const destParentDriveId = this._getCurrentParentDriveId(destProviderId);

    for (const id of this.clipboard.fileIds) {
      const original = this._findAnyFile(id);
      if (!original) continue;

      if (original.providerId === destProviderId && this.clipboard.action === 'cut') {
        const token = this._requireValidToken(destProviderId);
        if (!token) return;
        try {
          await cloudIntegrator.moveGDriveFile(token, original.driveId, original.parentDriveId, destParentDriveId);
          storageEngine.updateFile(original.id, { path: this.currentPath, parentDriveId: destParentDriveId });
          app?.showToast(`Moved "${original.name}" to ${this.currentPath}`, 'success');
        } catch (err) {
          this._handleCloudError(err, destProviderId);
        }
      } else {
        if (original.type === 'folder') {
          app?.showToast('Folder copy across locations is not supported; select files instead.', 'warning');
          continue;
        }
        if (this.clipboard.action === 'cut') {
          const ok = confirm(`Move "${original.name}" to ${this.getProviderLabel(destProviderId)}? It will be deleted from the source only after the copy succeeds.`);
          if (!ok) continue;
        }
        await transferEngine.startTransfer(
          original,
          original.providerId,
          destProviderId,
          this.clipboard.action === 'cut' ? 'move' : 'copy'
        );
      }
    }

    if (this.clipboard.action === 'cut') this.clipboard = null;
    this.render();
    this.updateActionRibbonState();
  }

  renameSelectedPrompt() {
    if (this.selectedFileIds.size !== 1) return;
    const fileId = Array.from(this.selectedFileIds)[0];
    const file = this._findAnyFile(fileId);
    if (!file) return;

    this._renameTargetId = fileId;
    const modal = document.getElementById('win-rename-modal');
    const input = document.getElementById('win-rename-input');
    const errEl = document.getElementById('win-rename-error');
    if (errEl) errEl.style.display = 'none';
    if (input) input.value = file.name;
    if (modal) {
      modal.classList.add('active');
      setTimeout(() => {
        input?.focus();
        input?.select();
      }, 100);
    }
  }

  async deleteSelected() {
    if (this.selectedFileIds.size === 0) return;
    const ids = Array.from(this.selectedFileIds);
    const first = this._findAnyFile(ids[0]);
    const label = ids.length === 1 && first ? `"${first.name}"` : `${ids.length} selected items`;

    if (!confirm(`Delete ${label} permanently from Google Drive?`)) return;

    let deletedCount = 0;
    const touchedProviders = new Set();

    for (const id of ids) {
      const file = this._findAnyFile(id);
      if (!file) continue;
      const token = this._requireValidToken(file.providerId);
      if (!token) continue;
      try {
        await cloudIntegrator.deleteGDriveFile(token, file.driveId);
        storageEngine.deleteFile(id);
        this.selectedFileIds.delete(id);
        touchedProviders.add(file.providerId);
        deletedCount++;
      } catch (err) {
        this._handleCloudError(err, file.providerId);
      }
    }

    this.activeContextMenuFile = null;
    this.updateActionRibbonState();
    this.render();

    if (deletedCount > 0 && typeof app !== 'undefined') {
      for (const pid of touchedProviders) {
        await app.refreshProviderQuota(pid);
      }
      app.renderProviders();
      app.updateHeaderStorageStats();
      app.populateTransferSelects();
      ChartEngine.renderStorageDonutChart('storage-donut-chart', storageEngine.getProviders());
      ChartEngine.renderFileTypeBreakdown('file-type-breakdown-chart', storageEngine.getFiles());
      app.showToast(`Deleted ${deletedCount} item(s) from Google Drive.`, 'success');
    }
  }

  async toggleStarSelected() {
    const ids = Array.from(this.selectedFileIds);
    for (const id of ids) {
      const file = this._findAnyFile(id);
      if (!file) continue;
      const token = this._requireValidToken(file.providerId);
      if (!token) continue;
      try {
        const nextStarred = !file.starred;
        await cloudIntegrator.setGDriveStarred(token, file.driveId, nextStarred);
        storageEngine.updateFile(id, { starred: nextStarred });
      } catch (err) {
        this._handleCloudError(err, file.providerId);
      }
    }
    this.render();
  }

  downloadSelected() {
    this.selectedFileIds.forEach(id => {
      if (typeof app !== 'undefined') app.downloadFile(id);
    });
  }

  openNewFolderModal() {
    const input = document.getElementById('win-new-folder-name');
    if (input) input.value = 'New folder';
    document.getElementById('win-new-folder-modal')?.classList.add('active');
    setTimeout(() => input?.focus(), 100);
  }

  openPropertiesModal(file = null) {
    const targetFile = file || this.activeContextMenuFile || (this.selectedFileIds.size ? this._findAnyFile(Array.from(this.selectedFileIds)[0]) : null);
    if (!targetFile) return;

    this.activeContextMenuFile = targetFile;

    const setText = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
    setText('prop-title-name', `${targetFile.name} Properties`);
    const nameInput = document.getElementById('prop-input-name');
    if (nameInput) nameInput.value = targetFile.name;
    setText('prop-file-type', targetFile.type === 'folder' ? 'File Folder' : `${(targetFile.type || 'file').toUpperCase()} File`);
    setText('prop-file-location', targetFile.path || '/');
    setText('prop-file-size', targetFile.type === 'folder' ? '-' : `${this.formatBytes(targetFile.sizeBytes)} (${(targetFile.sizeBytes || 0).toLocaleString()} bytes)`);
    setText('prop-file-provider', this.getProviderLabel(targetFile.providerId));
    setText('prop-cloud-provider', this.getProviderLabel(targetFile.providerId));
    setText('prop-file-created', new Date(targetFile.lastModified || Date.now()).toLocaleString());
    setText('prop-file-modified', new Date(targetFile.lastModified || Date.now()).toLocaleString());
    setText('prop-cloud-starred', targetFile.starred ? 'Yes' : 'No');
    setText('prop-detail-id', targetFile.driveId || targetFile.id);
    setText('prop-detail-mime', targetFile.mimeType || 'application/octet-stream');

    const bigIcon = document.getElementById('prop-big-icon');
    if (bigIcon) bigIcon.textContent = targetFile.type === 'folder' ? '📁' : this.getFileEmoji(targetFile.type);

    document.getElementById('win-properties-modal')?.classList.add('active');
  }

  /* ── Render Explorer Views ────────────────────────────── */

  render() {
    this.updateBreadcrumbs();
    this.updateNavButtons();
    this.updateStatusBar();
    this.renderLeftTreeCounts();

    const container = document.getElementById('files-container');
    if (!container) return;

    if (this._isBusy) {
      container.className = 'win-files-container';
      container.innerHTML = `
        <div class="state-box state-box--loading">
          <div class="state-spinner" aria-hidden="true"></div>
          <p class="state-box-title">Syncing Google Drive...</p>
          <p class="state-box-text">Fetching your real files and folders.</p>
        </div>
      `;
      return;
    }

    const providers = storageEngine.getProviders();
    if (providers.length === 0) {
      container.className = 'win-files-container';
      container.innerHTML = `
        <div class="state-box">
          <i class="ph ph-cloud-slash" aria-hidden="true"></i>
          <p class="state-box-title">No cloud accounts connected</p>
          <p class="state-box-text">Connect Google Drive to view, upload, search, share, and manage your real files.</p>
          <button type="button" class="btn btn-primary" onclick="app.openAddProviderModal()">
            <i class="ph ph-plug" aria-hidden="true"></i> Connect Google Drive
          </button>
        </div>
      `;
      return;
    }

    const files = this.getFilteredAndSortedFiles();

    if (files.length === 0) {
      const emptyTitle = this.currentSearchQuery
        ? 'No matching files found'
        : (this.currentTypeFilter === 'starred' ? 'No starred files' : 'This folder is empty');
      const emptySub = this.currentSearchQuery
        ? 'Try a different search query or clear the filter.'
        : 'Upload a file or create a new folder in Google Drive.';
      container.className = 'win-files-container';
      container.innerHTML = `
        <div class="state-box">
          <i class="ph ph-folder-open" aria-hidden="true"></i>
          <p class="state-box-title">${escapeHtml(emptyTitle)}</p>
          <p class="state-box-text">${escapeHtml(emptySub)}</p>
        </div>
      `;
      return;
    }

    if (this.currentViewMode === 'grid') {
      container.className = 'win-files-container win-files-grid';
      container.innerHTML = files.map(f => this.renderGridItem(f, providers)).join('');
    } else if (this.currentViewMode === 'details') {
      container.className = 'win-files-container';
      container.innerHTML = `
        <table class="win-files-table">
          <thead>
            <tr>
              <th data-sort="name" style="width: 42%;">Name <i class="ph ph-caret-up-down" aria-hidden="true"></i></th>
              <th data-sort="date">Date modified <i class="ph ph-caret-up-down" aria-hidden="true"></i></th>
              <th data-sort="type">Type <i class="ph ph-caret-up-down" aria-hidden="true"></i></th>
              <th data-sort="size">Size <i class="ph ph-caret-up-down" aria-hidden="true"></i></th>
              <th>Cloud Drive</th>
            </tr>
          </thead>
          <tbody>
            ${files.map(f => this.renderDetailsRow(f, providers)).join('')}
          </tbody>
        </table>
      `;
    } else {
      container.className = 'win-files-container win-files-tiles';
      container.innerHTML = files.map(f => this.renderTileItem(f, providers)).join('');
    }

    this.attachItemEventListeners();
    this.highlightSelectedElements();
  }

  setSort(field) {
    if (this.sortField === field) {
      this.sortOrder = this.sortOrder === 'asc' ? 'desc' : 'asc';
    } else {
      this.sortField = field;
      this.sortOrder = 'asc';
    }
    this.render();
  }

  renderGridItem(file, providers) {
    const isFolder = file.type === 'folder';
    const isSelected = this.selectedFileIds.has(file.id);
    const provider = providers.find(p => p.id === file.providerId);
    const providerIcon = this.getProviderIcon(file.providerId);
    const safeName = escapeHtml(file.name);
    const safeId = escapeHtml(file.id);
    const safeProviderName = escapeHtml(provider ? provider.name : 'Google Drive');

    const previewContent = isFolder
      ? `<i class="ph ph-folder-fill" style="color: var(--status-warning); font-size: 3rem;" aria-hidden="true"></i>`
      : `<i class="${this.getTypeIcon(file.type)}" style="color: ${this.getTypeColor(file.type)}; font-size: 2.5rem;" aria-hidden="true"></i>`;

    return `
      <div class="win-file-item ${isSelected ? 'selected' : ''}" data-file-id="${safeId}" draggable="true" tabindex="0" role="button" aria-label="${safeName}">
        <div class="win-file-checkbox" aria-hidden="true"><i class="ph ph-check"></i></div>
        <div class="win-file-thumb">
          ${previewContent}
          <div class="win-file-provider-badge" title="${safeProviderName}" aria-hidden="true">${providerIcon}</div>
        </div>
        <div class="win-file-meta">
          <div class="win-file-name" title="${safeName}">${safeName}</div>
          <div class="win-file-subtext">
            <span>${isFolder ? 'Folder' : this.formatBytes(file.sizeBytes)}</span>
            <span>${file.starred ? '★' : ''}</span>
          </div>
        </div>
      </div>
    `;
  }

  renderDetailsRow(file, providers) {
    const isFolder = file.type === 'folder';
    const isSelected = this.selectedFileIds.has(file.id);
    const provider = providers.find(p => p.id === file.providerId);
    const safeName = escapeHtml(file.name);
    const safeId = escapeHtml(file.id);
    const safeType = escapeHtml(isFolder ? 'File Folder' : (file.type || 'file'));
    const safeProviderName = escapeHtml(provider ? provider.name : 'Google Drive');
    const typeIcon = isFolder
      ? '<i class="ph ph-folder-fill" style="color: var(--status-warning); font-size: 1.1rem;" aria-hidden="true"></i>'
      : `<i class="${this.getTypeIcon(file.type)}" style="color: ${this.getTypeColor(file.type)};" aria-hidden="true"></i>`;

    return `
      <tr class="${isSelected ? 'selected' : ''}" data-file-id="${safeId}" draggable="true" tabindex="0">
        <td>
          <div class="win-detail-name-cell">
            ${typeIcon}
            <span style="font-weight: 500; color: var(--text-main); overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${safeName}</span>
          </div>
        </td>
        <td>${new Date(file.lastModified || Date.now()).toLocaleDateString()}</td>
        <td style="text-transform: capitalize;">${safeType}</td>
        <td>${isFolder ? '-' : this.formatBytes(file.sizeBytes)}</td>
        <td><span class="demo-pill">${safeProviderName}</span></td>
      </tr>
    `;
  }

  renderTileItem(file, providers) {
    const isFolder = file.type === 'folder';
    const isSelected = this.selectedFileIds.has(file.id);
    const provider = providers.find(p => p.id === file.providerId);
    const safeName = escapeHtml(file.name);
    const safeId = escapeHtml(file.id);
    const safeProviderName = escapeHtml(provider ? provider.name : 'Google Drive');
    const typeIcon = isFolder
      ? '<i class="ph ph-folder-fill win-tile-icon" style="color: var(--status-warning);" aria-hidden="true"></i>'
      : `<i class="${this.getTypeIcon(file.type)} win-tile-icon" style="color: ${this.getTypeColor(file.type)};" aria-hidden="true"></i>`;

    return `
      <div class="win-tile-item ${isSelected ? 'selected' : ''}" data-file-id="${safeId}" draggable="true" tabindex="0" role="button" aria-label="${safeName}">
        ${typeIcon}
        <div style="flex: 1; min-width: 0;">
          <div class="win-file-name">${safeName}</div>
          <div style="font-size: 0.75rem; color: var(--text-muted); display: flex; gap: 6px; margin-top: 2px;">
            <span>${isFolder ? 'Folder' : this.formatBytes(file.sizeBytes)}</span>
            <span>•</span>
            <span>${safeProviderName}</span>
          </div>
        </div>
      </div>
    `;
  }

  attachItemEventListeners() {
    const items = document.querySelectorAll('.win-file-item, .win-files-table tbody tr, .win-tile-item');
    items.forEach(el => {
      const fileId = el.dataset.fileId;
      const file = this._findAnyFile(fileId);
      if (!file) return;

      el.addEventListener('click', (e) => {
        const isMulti = e.ctrlKey || e.metaKey || Boolean(e.target.closest('.win-file-checkbox'));
        this.selectFile(fileId, isMulti);
      });

      el.addEventListener('keydown', (e) => {
        if (e.key === ' ') {
          e.preventDefault();
          this.selectFile(fileId, e.ctrlKey || e.metaKey);
        } else if (e.key === 'Enter') {
          e.preventDefault();
          if (file.type === 'folder') this.navigateToFolder(file);
          else this.openPreviewModal(file);
        }
      });

      el.addEventListener('dblclick', (e) => {
        e.preventDefault();
        if (file.type === 'folder') this.navigateToFolder(file);
        else this.openPreviewModal(file);
      });

      el.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.selectFile(fileId, false);
        this.openContextMenu(e, file);
      });

      el.addEventListener('dragstart', (e) => {
        e.dataTransfer.setData('text/plain', fileId);
        e.dataTransfer.effectAllowed = 'move';
      });

      if (file.type === 'folder') {
        el.addEventListener('dragover', (e) => {
          e.preventDefault();
          el.style.outline = '2px dashed var(--accent)';
        });
        el.addEventListener('dragleave', () => { el.style.outline = ''; });
        el.addEventListener('drop', async (e) => {
          e.preventDefault();
          el.style.outline = '';
          const draggedId = e.dataTransfer.getData('text/plain');
          const draggedFile = this._findAnyFile(draggedId);
          if (!draggedFile || draggedId === fileId || draggedFile.providerId !== file.providerId) return;

          const token = this._requireValidToken(file.providerId);
          if (!token) return;
          try {
            const targetPath = `${this.currentPath === '/' ? '/' : this.currentPath}${file.name}/`;
            await cloudIntegrator.moveGDriveFile(token, draggedFile.driveId, draggedFile.parentDriveId, file.driveId);
            storageEngine.updateFile(draggedId, { path: targetPath, parentDriveId: file.driveId });
            app?.showToast(`Moved "${draggedFile.name}" into "${file.name}"`, 'success');
            this.render();
          } catch (err) {
            this._handleCloudError(err, file.providerId);
          }
        });
      }
    });
  }

  /* ── Left Sidebar Tree Updates ────────────────────────── */

  renderLeftTreeCounts() {
    const allFiles = storageEngine.getFiles();
    const countAll = document.getElementById('tree-count-all');
    const countDoc = document.getElementById('tree-count-doc');
    const countImg = document.getElementById('tree-count-img');
    const countVid = document.getElementById('tree-count-vid');
    const countStar = document.getElementById('tree-count-star');

    if (countAll) countAll.textContent = allFiles.length;
    if (countDoc) countDoc.textContent = allFiles.filter(f => f.type === 'document').length;
    if (countImg) countImg.textContent = allFiles.filter(f => f.type === 'image').length;
    if (countVid) countVid.textContent = allFiles.filter(f => f.type === 'video').length;
    if (countStar) countStar.textContent = allFiles.filter(f => f.starred).length;

    const drivesList = document.getElementById('win-tree-drives-list');
    if (drivesList) {
      const providers = storageEngine.getProviders();
      if (providers.length === 0) {
        drivesList.innerHTML = `<div style="padding: 8px 10px; font-size: 0.78rem; color: var(--text-muted);">No drives connected</div>`;
      } else {
        drivesList.innerHTML = providers.map(p => {
          const providerFiles = allFiles.filter(f => f.providerId === p.id);
          const isActive = this.currentProviderFilter === p.id;
          const safeId = escapeHtml(p.id);
          const safeName = escapeHtml(p.name);
          const safeIcon = sanitizeIconClass(p.icon);
          return `
            <button type="button" class="win-tree-node ${isActive ? 'active' : ''}" data-provider="${safeId}" data-type="all">
              <i class="ph ${safeIcon}" aria-hidden="true"></i>
              <span style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${safeName}</span>
              <span class="win-node-badge">${providerFiles.length}</span>
            </button>
          `;
        }).join('');
      }
    }
  }

  /* ── Context Menu & Preview ──────────────────────────── */

  openContextMenu(e, file) {
    this.activeContextMenuFile = file;
    const menu = document.getElementById('file-context-menu');
    if (!menu) return;

    menu.style.left = `${Math.min(e.clientX, window.innerWidth - 220)}px`;
    menu.style.top = `${Math.min(e.clientY, window.innerHeight - 200)}px`;
    menu.classList.add('show');
  }

  async openPreviewModal(file) {
    const modal = document.getElementById('preview-modal');
    if (!modal) return;

    const titleEl = document.getElementById('preview-modal-title');
    if (titleEl) titleEl.textContent = file.name;

    const body = document.getElementById('preview-modal-body');
    if (!body) return;

    const safeName = escapeHtml(file.name);
    const metaLine = `${this.formatBytes(file.sizeBytes)} • ${new Date(file.lastModified || Date.now()).toLocaleDateString()} • ${escapeHtml(this.getProviderLabel(file.providerId))}`;

    body.innerHTML = `
      <div class="state-box state-box--loading">
        <div class="state-spinner" aria-hidden="true"></div>
        <p class="state-box-text">Loading preview from Google Drive...</p>
      </div>
    `;
    modal.classList.add('active');

    const token = this._requireValidToken(file.providerId);
    if (!token) {
      body.innerHTML = `
        <div class="state-box state-box--error">
          <i class="ph ph-warning-circle" aria-hidden="true"></i>
          <p class="state-box-title">Login expired</p>
          <p class="state-box-text">Reconnect your Google Drive account to preview this file.</p>
        </div>
      `;
      return;
    }

    const canFetchPreview = (file.type === 'image' || file.type === 'code' || (file.mimeType || '').startsWith('text/')) && (file.sizeBytes || 0) <= 15 * 1024 * 1024;
    if (!canFetchPreview) {
      const safeWebLink = sanitizeUrl(file.webViewLink);
      body.innerHTML = `
        <div style="font-size: 0.8rem; color: var(--text-muted);">${metaLine}</div>
        <div class="state-box">
          <i class="${this.getTypeIcon(file.type)}" aria-hidden="true"></i>
          <p class="state-box-title">${safeName}</p>
          <p class="state-box-text">Use Download to save this file, or open it directly in Google Drive.</p>
          <div style="display: flex; gap: 8px; flex-wrap: wrap; justify-content: center;">
            <button type="button" class="btn btn-primary" onclick="app.downloadFile('${escapeHtml(file.id)}')">
              <i class="ph ph-download-simple" aria-hidden="true"></i> Download
            </button>
            ${safeWebLink ? `<a class="btn btn-secondary" href="${escapeHtml(safeWebLink)}" target="_blank" rel="noopener noreferrer">Open in Drive</a>` : ''}
          </div>
        </div>
      `;
      return;
    }

    try {
      const { blob } = await cloudIntegrator.downloadGDriveFile(token, file);
      if (file.type === 'image') {
        const objUrl = URL.createObjectURL(blob);
        body.innerHTML = `
          <div style="font-size: 0.8rem; color: var(--text-muted);">${metaLine}</div>
          <div class="media-preview-container">
            <img src="${escapeHtml(objUrl)}" alt="${safeName}" style="max-width: 100%; max-height: 55vh; object-fit: contain;" />
          </div>
        `;
      } else {
        const text = (await blob.text()).slice(0, 8000);
        body.innerHTML = `
          <div style="font-size: 0.8rem; color: var(--text-muted);">${metaLine}</div>
          <pre class="code-preview"><code>${escapeHtml(text)}</code></pre>
        `;
      }
    } catch (err) {
      body.innerHTML = `
        <div class="state-box state-box--error">
          <i class="ph ph-warning-circle" aria-hidden="true"></i>
          <p class="state-box-title">Preview unavailable</p>
          <p class="state-box-text">${escapeHtml(err.message || 'Could not load file from Google Drive.')}</p>
        </div>
      `;
    }
  }

  /* ── File Upload Processing ──────────────────────────── */

  async handleFileUpload(filesList) {
    if (!filesList || !filesList.length) return;
    const providerId = this._getTargetProviderId();
    if (!providerId) {
      app?.showToast('Connect a Google Drive account first.', 'warning');
      app?.openAddProviderModal();
      return;
    }

    const token = this._requireValidToken(providerId);
    if (!token) return;

    const parentDriveId = this._getCurrentParentDriveId(providerId);
    let uploadedCount = 0;

    for (const f of Array.from(filesList)) {
      try {
        app?.showToast(`Uploading "${f.name}" (0%)...`);
        const created = await cloudIntegrator.uploadGDriveFile(token, f, parentDriveId, providerId, (loaded, total) => {
          if (total > 0 && loaded === total) {
            app?.showToast(`Finishing upload for "${f.name}"...`);
          }
        });
        created.path = this.currentPath;
        storageEngine.addFile(created);
        uploadedCount++;
      } catch (err) {
        this._handleCloudError(err, providerId);
      }
    }

    if (uploadedCount > 0 && typeof app !== 'undefined') {
      await app.refreshProviderQuota(providerId);
      app.renderProviders();
      app.updateHeaderStorageStats();
      app.populateTransferSelects();
      ChartEngine.renderStorageDonutChart('storage-donut-chart', storageEngine.getProviders());
      ChartEngine.renderFileTypeBreakdown('file-type-breakdown-chart', storageEngine.getFiles());
      app.showToast(`Uploaded ${uploadedCount} file(s) to Google Drive.`, 'success');
    }
    this.render();
  }

  /* ── Utilities ────────────────────────────────────────── */

  formatBytes(bytes) {
    if (!bytes || bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
  }

  getTypeIcon(type) {
    const icons = {
      folder: 'ph-folder-fill',
      document: 'ph-file-text',
      image: 'ph-image',
      video: 'ph-video',
      audio: 'ph-music-note',
      code: 'ph-code',
      archive: 'ph-file-zip'
    };
    return `ph ${icons[type] || 'ph-file'}`;
  }

  getTypeColor(type) {
    if (type === 'folder') return 'var(--status-warning)';
    return 'var(--accent-soft-text)';
  }

  getFileEmoji(type) {
    const emojis = { folder: '📁', document: '📄', image: '🖼️', video: '🎬', audio: '🎵', code: '💻' };
    return emojis[type] || '📄';
  }

  getProviderIcon(providerId) {
    const p = storageEngine.getProvider(providerId);
    if (p?.type === 'dropbox') return '<i class="ph ph-dropbox-logo"></i>';
    if (p?.type === 'onedrive') return '<i class="ph ph-windows-logo"></i>';
    return '<i class="ph ph-google-logo"></i>';
  }

  getProviderLabel(providerId) {
    const p = storageEngine.getProvider(providerId);
    return p ? p.name : 'Google Drive';
  }
}

const fileManager = new FileManager();
