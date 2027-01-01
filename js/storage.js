/* ==========================================================================
   OmniCloud - Client Persistence Engine (LocalStorage + IndexedDB)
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

window.sanitizeColor = function sanitizeColor(color, fallback = 'var(--accent)') {
  if (typeof color !== 'string') return fallback;
  const trimmed = color.trim();
  if (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(trimmed)) return trimmed;
  if (/^var\(--[a-zA-Z0-9-]+\)$/.test(trimmed)) return trimmed;
  return fallback;
};

window.sanitizeIconClass = function sanitizeIconClass(icon, fallback = 'ph-cloud') {
  if (typeof icon !== 'string') return fallback;
  const cleaned = icon.trim().replace(/[^a-zA-Z0-9_-]/g, '');
  return cleaned || fallback;
};

class StorageManager {
  constructor() {
    this.STORAGE_KEY_PROVIDERS = 'omnicloud_providers_v1';
    this.STORAGE_KEY_FILES = 'omnicloud_files_v1';
    this.STORAGE_KEY_TRANSFERS = 'omnicloud_transfers_v1';
    this.STORAGE_KEY_SETTINGS = 'omnicloud_settings_v1';
    this.dbName = 'OmniCloudDB';
    this.dbVersion = 1;
    this.db = null;
  }

  async init() {
    if (localStorage.getItem(this.STORAGE_KEY_PROVIDERS) === null) {
      localStorage.setItem(this.STORAGE_KEY_PROVIDERS, JSON.stringify(INITIAL_PROVIDERS));
    }
    if (localStorage.getItem(this.STORAGE_KEY_FILES) === null) {
      localStorage.setItem(this.STORAGE_KEY_FILES, JSON.stringify(INITIAL_FILES));
    }
    if (localStorage.getItem(this.STORAGE_KEY_TRANSFERS) === null) {
      localStorage.setItem(this.STORAGE_KEY_TRANSFERS, JSON.stringify(INITIAL_TRANSFERS));
    }

    await this.initIndexedDB();
  }

  clearAllData() {
    localStorage.setItem(this.STORAGE_KEY_FILES, JSON.stringify([]));
    localStorage.setItem(this.STORAGE_KEY_TRANSFERS, JSON.stringify([]));
    if (this.db) {
      try {
        const tx = this.db.transaction('fileBlobs', 'readwrite');
        tx.objectStore('fileBlobs').clear();
      } catch (e) {}
    }
  }

  initIndexedDB() {
    return new Promise((resolve) => {
      try {
        const request = indexedDB.open(this.dbName, this.dbVersion);
        request.onupgradeneeded = (event) => {
          const db = event.target.result;
          if (!db.objectStoreNames.contains('fileBlobs')) {
            db.createObjectStore('fileBlobs', { keyPath: 'id' });
          }
        };
        request.onsuccess = (event) => {
          this.db = event.target.result;
          resolve();
        };
        request.onerror = () => {
          resolve();
        };
      } catch (e) {
        resolve();
      }
    });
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

  async addProvider(newProvider) {
    const providers = this.getProviders();
    const existingIndex = providers.findIndex(p => p.id === newProvider.id);
    if (existingIndex >= 0) {
      providers[existingIndex] = { ...providers[existingIndex], ...newProvider };
    } else {
      providers.push(newProvider);
    }
    this.saveProviders(providers);
  }

  async deleteProvider(providerId) {
    const providers = this.getProviders().filter(p => p.id !== providerId);
    this.saveProviders(providers);

    const allFiles = this.getFiles();
    const removedIds = allFiles.filter(f => f.providerId === providerId).map(f => f.id);
    this.saveFiles(allFiles.filter(f => f.providerId !== providerId));

    if (this.db && removedIds.length) {
      try {
        const tx = this.db.transaction('fileBlobs', 'readwrite');
        const store = tx.objectStore('fileBlobs');
        removedIds.forEach(id => store.delete(id));
      } catch (e) {}
    }
  }

  async updateProviderStatus(id, status) {
    const providers = this.getProviders();
    const target = providers.find(p => p.id === id);
    if (target) {
      target.status = status;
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

  addFile(fileMetaData, fileBlob = null) {
    const files = this.getFiles();
    const existingIndex = files.findIndex(f => f.id === fileMetaData.id);
    if (existingIndex >= 0) {
      files[existingIndex] = fileMetaData;
    } else {
      files.unshift(fileMetaData);
    }
    this.saveFiles(files);

    if (fileBlob && this.db) {
      try {
        const tx = this.db.transaction('fileBlobs', 'readwrite');
        tx.objectStore('fileBlobs').put({ id: fileMetaData.id, blob: fileBlob });
      } catch (e) {}
    }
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

    if (this.db) {
      try {
        const tx = this.db.transaction('fileBlobs', 'readwrite');
        const store = tx.objectStore('fileBlobs');
        idsToDelete.forEach(id => store.delete(id));
      } catch (e) {}
    }
  }

  updateFile(fileId, updates) {
    const files = this.getFiles();
    const target = files.find(f => f.id === fileId);
    if (target) {
      Object.assign(target, updates);
      target.lastModified = new Date().toISOString();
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

  moveFiles(fileIds, targetPath, targetProviderId = null) {
    const files = this.getFiles();
    fileIds.forEach(id => {
      const f = files.find(item => item.id === id);
      if (f) {
        f.path = targetPath;
        if (targetProviderId) f.providerId = targetProviderId;
        f.lastModified = new Date().toISOString();
      }
    });
    this.saveFiles(files);
  }

  createFolder(folderName, currentPath = '/', providerId = 'local_disk') {
    const newFolder = {
      id: 'folder_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5),
      name: folderName,
      type: 'folder',
      mimeType: 'application/vnd.google-apps.folder',
      sizeBytes: 0,
      providerId: providerId,
      path: currentPath,
      starred: false,
      encrypted: false,
      lastModified: new Date().toISOString(),
      tags: ['Folder'],
      previewUrl: null
    };
    this.addFile(newFolder);
    return newFolder;
  }

  toggleStarFile(fileId) {
    const files = this.getFiles();
    const target = files.find(f => f.id === fileId);
    if (target) {
      target.starred = !target.starred;
      this.saveFiles(files);
    }
  }

  getFileBlob(fileId) {
    return new Promise((resolve) => {
      if (!this.db) return resolve(null);
      try {
        const tx = this.db.transaction('fileBlobs', 'readonly');
        const request = tx.objectStore('fileBlobs').get(fileId);
        request.onsuccess = () => resolve(request.result ? request.result.blob : null);
        request.onerror = () => resolve(null);
      } catch (e) {
        resolve(null);
      }
    });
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

  updateTransferProgress(id, progress, status = 'in_progress') {
    const transfers = this.getTransfers();
    const target = transfers.find(t => t.id === id);
    if (target) {
      target.progress = progress;
      target.status = status;
      this.saveTransfers(transfers);
    }
  }
}

const storageEngine = new StorageManager();
