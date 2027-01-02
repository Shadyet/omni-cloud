/* ==========================================================================
   OmniCloud - Client State & Metadata Cache (No Fake Data)
   ========================================================================== */

window.escapeHtml = function escapeHtml(value) {
  if (value === null || value === undefined) return '';
  return String(value).replace(/[&<>"']/g, ch => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[ch]));
};

window.sanitizeUrl = function sanitizeUrl(url) {
  if (typeof url !== 'string' || !url.trim()) return '';
  const trimmed = url.trim();
  if (/^(https?:|blob:|data:image\/)/i.test(trimmed)) return trimmed;
  return '';
};

window.sanitizeIconClass = function sanitizeIconClass(icon, fallback = 'ph-cloud') {
  if (typeof icon !== 'string') return fallback;
  const cleaned = icon.trim().replace(/[^a-zA-Z0-9_-]/g, '');
  return cleaned || fallback;
};

class StorageManager {
  constructor() {
    this.STORAGE_KEY_PROVIDERS = 'omnicloud_providers_v2';
    this.STORAGE_KEY_FILES = 'omnicloud_files_v2';
    this.STORAGE_KEY_TRANSFERS = 'omnicloud_transfers_v2';
  }

  async init() {
    // Clean up legacy v1 mock keys if present
    localStorage.removeItem('omnicloud_providers_v1');
    localStorage.removeItem('omnicloud_files_v1');
    localStorage.removeItem('omnicloud_transfers_v1');
    localStorage.removeItem('omnicloud_auth_session_v1');

    if (localStorage.getItem(this.STORAGE_KEY_PROVIDERS) === null) {
      localStorage.setItem(this.STORAGE_KEY_PROVIDERS, '[]');
    }
    if (localStorage.getItem(this.STORAGE_KEY_FILES) === null) {
      localStorage.setItem(this.STORAGE_KEY_FILES, '[]');
    }
    if (localStorage.getItem(this.STORAGE_KEY_TRANSFERS) === null) {
      localStorage.setItem(this.STORAGE_KEY_TRANSFERS, '[]');
    }

    // Mark any providers whose OAuth token has expired as disconnected
    const providers = this.getProviders();
    let changed = false;
    providers.forEach(p => {
      if (p.credentials?.expiresAt && Date.now() >= p.credentials.expiresAt && p.status === 'connected') {
        p.status = 'disconnected';
        changed = true;
      }
    });
    if (changed) this.saveProviders(providers);
  }

  // --- Providers ---

  getProviders() {
    try {
      return JSON.parse(localStorage.getItem(this.STORAGE_KEY_PROVIDERS) || '[]');
    } catch {
      return [];
    }
  }

  saveProviders(providers) {
    localStorage.setItem(this.STORAGE_KEY_PROVIDERS, JSON.stringify(providers));
  }

  getProvider(providerId) {
    return this.getProviders().find(p => p.id === providerId) || null;
  }

  getValidToken(providerId) {
    const p = this.getProvider(providerId);
    if (!p || !p.credentials?.token) return null;
    if (p.credentials.expiresAt && Date.now() >= p.credentials.expiresAt) {
      this.updateProviderStatus(providerId, 'disconnected');
      return null;
    }
    return p.credentials.token;
  }

  addProvider(newProvider) {
    const providers = this.getProviders();
    const existingIndex = providers.findIndex(p => p.id === newProvider.id);
    if (existingIndex >= 0) {
      providers[existingIndex] = { ...providers[existingIndex], ...newProvider };
    } else {
      providers.push(newProvider);
    }
    this.saveProviders(providers);
  }

  deleteProvider(providerId) {
    const providers = this.getProviders().filter(p => p.id !== providerId);
    this.saveProviders(providers);
    this.saveFiles(this.getFiles().filter(f => f.providerId !== providerId));
  }

  updateProviderStatus(id, status) {
    const providers = this.getProviders();
    const target = providers.find(p => p.id === id);
    if (target) {
      target.status = status;
      target.lastSync = new Date().toISOString();
      this.saveProviders(providers);
    }
  }

  updateProviderQuota(id, quota) {
    const providers = this.getProviders();
    const target = providers.find(p => p.id === id);
    if (target && quota) {
      target.totalStorageGB = quota.totalStorageGB;
      target.usedStorageGB = quota.usedStorageGB;
      target.unlimited = Boolean(quota.unlimited);
      target.lastSync = new Date().toISOString();
      this.saveProviders(providers);
    }
  }

  // --- Files ---

  getFiles() {
    try {
      return JSON.parse(localStorage.getItem(this.STORAGE_KEY_FILES) || '[]');
    } catch {
      return [];
    }
  }

  saveFiles(files) {
    localStorage.setItem(this.STORAGE_KEY_FILES, JSON.stringify(files));
  }

  replaceProviderFiles(providerId, providerFiles) {
    const otherFiles = this.getFiles().filter(f => f.providerId !== providerId);
    this.saveFiles([...providerFiles, ...otherFiles]);
  }

  addFile(fileMetaData) {
    const files = this.getFiles();
    const existingIndex = files.findIndex(f => f.id === fileMetaData.id);
    if (existingIndex >= 0) {
      files[existingIndex] = fileMetaData;
    } else {
      files.unshift(fileMetaData);
    }
    this.saveFiles(files);
  }

  deleteFile(fileId) {
    const files = this.getFiles();
    const target = files.find(f => f.id === fileId);
    const idsToDelete = new Set([fileId]);

    if (target && target.type === 'folder') {
      const parentPath = (target.path || '/').endsWith('/') ? (target.path || '/') : (target.path + '/');
      const folderPrefix = `${parentPath}${target.name}/`;
      files.forEach(f => {
        const fPath = (f.path || '/').endsWith('/') ? (f.path || '/') : (f.path + '/');
        if (f.providerId === target.providerId && fPath.startsWith(folderPrefix)) {
          idsToDelete.add(f.id);
        }
      });
    }

    this.saveFiles(files.filter(f => !idsToDelete.has(f.id)));
  }

  updateFile(fileId, updates) {
    const files = this.getFiles();
    const target = files.find(f => f.id === fileId);
    if (target) {
      Object.assign(target, updates);
      this.saveFiles(files);
      return target;
    }
    return null;
  }

  renameFile(fileId, newName) {
    const files = this.getFiles();
    const target = files.find(f => f.id === fileId);
    if (!target) return null;

    if (target.type === 'folder' && newName !== target.name) {
      const parentPath = (target.path || '/').endsWith('/') ? (target.path || '/') : (target.path + '/');
      const oldPrefix = `${parentPath}${target.name}/`;
      const newPrefix = `${parentPath}${newName}/`;
      files.forEach(f => {
        if (f.id !== target.id && f.providerId === target.providerId && typeof f.path === 'string' && f.path.startsWith(oldPrefix)) {
          f.path = newPrefix + f.path.slice(oldPrefix.length);
        }
      });
    }

    target.name = newName;
    target.lastModified = new Date().toISOString();
    this.saveFiles(files);
    return target;
  }

  // --- Transfers ---

  getTransfers() {
    try {
      return JSON.parse(localStorage.getItem(this.STORAGE_KEY_TRANSFERS) || '[]');
    } catch {
      return [];
    }
  }

  saveTransfers(transfers) {
    localStorage.setItem(this.STORAGE_KEY_TRANSFERS, JSON.stringify(transfers));
  }

  addTransfer(transferItem) {
    const transfers = this.getTransfers();
    transfers.unshift(transferItem);
    this.saveTransfers(transfers);
  }

  updateTransferProgress(id, progress, status = 'in_progress', errorMsg = '') {
    const transfers = this.getTransfers();
    const target = transfers.find(t => t.id === id);
    if (target) {
      target.progress = progress;
      target.status = status;
      if (errorMsg) target.error = errorMsg;
      this.saveTransfers(transfers);
    }
  }
}

const storageEngine = new StorageManager();
