/* ==========================================================================
   OmniCloud - Real Cloud Provider Integrator (No Fake Data)
   Stage 1: Google Drive REST API v3
   ========================================================================== */

class CloudApiError extends Error {
  constructor(message, code = 'API_ERROR', status = 0) {
    super(message);
    this.name = 'CloudApiError';
    this.code = code;
    this.status = status;
  }
}

class CloudIntegrator {

  /* ────────────────────────────────────────────────────────
     Provider Token & Error Handling
  ──────────────────────────────────────────────────────── */

  async _parseGDriveError(res, fallbackAction = 'complete request') {
    let errJson = {};
    try { errJson = await res.json(); } catch {}

    const reason = errJson?.error?.errors?.[0]?.reason || '';
    const rawMsg = errJson?.error?.message || `HTTP ${res.status}`;

    if (res.status === 401) {
      return new CloudApiError(
        'Google Drive login expired. Please reconnect your Google account.',
        'EXPIRED_TOKEN',
        401
      );
    }

    if (res.status === 429 || reason === 'rateLimitExceeded' || reason === 'userRateLimitExceeded') {
      return new CloudApiError(
        'Google Drive rate limit reached. Wait a few seconds and try again.',
        'RATE_LIMIT',
        res.status
      );
    }

    if (res.status === 507 || reason === 'storageQuotaExceeded' || reason === 'quotaExceeded') {
      return new CloudApiError(
        'Google Drive storage is full. Free up space in your Drive and try again.',
        'STORAGE_FULL',
        res.status
      );
    }

    if (res.status === 413 || reason === 'exportSizeLimitExceeded') {
      return new CloudApiError(
        'File is too large for this operation (Google export limit is 10 MB; binary upload uses resumable transfer).',
        'FILE_TOO_LARGE',
        res.status
      );
    }

    if (res.status === 403) {
      return new CloudApiError(
        `Permission denied by Google Drive while trying to ${fallbackAction}: ${rawMsg}`,
        'PERMISSION_DENIED',
        403
      );
    }

    return new CloudApiError(
      `Google Drive could not ${fallbackAction}: ${rawMsg}`,
      'API_ERROR',
      res.status
    );
  }

  /* ────────────────────────────────────────────────────────
     Unified Entry Points
  ──────────────────────────────────────────────────────── */

  async autoDetectQuota(providerType, credentials = {}) {
    if (providerType === 'gdrive') {
      return await this.fetchGDriveQuota(credentials.token);
    }
    throw new CloudApiError(`${providerType} is not enabled yet.`, 'NOT_IMPLEMENTED', 400);
  }

  async fetchFiles(providerType, token, providerId) {
    if (providerType === 'gdrive') {
      return await this.fetchGDriveFiles(token, providerId);
    }
    throw new CloudApiError(`${providerType} is not enabled yet.`, 'NOT_IMPLEMENTED', 400);
  }

  /* ────────────────────────────────────────────────────────
     GOOGLE DRIVE — Quota & User Info
  ──────────────────────────────────────────────────────── */

  async fetchGDriveQuota(accessToken) {
    if (!accessToken) {
      throw new CloudApiError('Google Drive sign-in required.', 'EXPIRED_TOKEN', 401);
    }

    const res = await fetch(
      'https://www.googleapis.com/drive/v3/about?fields=user(displayName,emailAddress),storageQuota(limit,usage,usageInDrive)',
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );

    if (!res.ok) {
      throw await this._parseGDriveError(res, 'read Google Drive quota');
    }

    const data = await res.json();
    const quota = data.storageQuota || {};
    const hasLimit = quota.limit !== undefined && quota.limit !== null && !isNaN(parseInt(quota.limit, 10));
    const totalBytes = hasLimit ? parseInt(quota.limit, 10) : 0;
    const usedBytes = parseInt(quota.usage ?? quota.usageInDrive ?? '0', 10) || 0;

    const totalGB = hasLimit ? parseFloat((totalBytes / 1073741824).toFixed(2)) : 0;
    const usedGB = parseFloat((usedBytes / 1073741824).toFixed(3));
    const userEmail = data.user?.emailAddress || data.user?.displayName || 'Google Drive User';

    return {
      success: true,
      unlimited: !hasLimit,
      totalStorageGB: totalGB,
      usedStorageGB: usedGB,
      usedBytes,
      totalBytes,
      user: userEmail,
      displayName: data.user?.displayName || userEmail,
      region: 'Google Drive'
    };
  }

  /* ────────────────────────────────────────────────────────
     GOOGLE DRIVE — List Files & Reconstruct Folder Paths
  ──────────────────────────────────────────────────────── */

  async fetchGDriveFiles(accessToken, providerId) {
    if (!accessToken) {
      throw new CloudApiError('Google Drive sign-in required.', 'EXPIRED_TOKEN', 401);
    }

    const fields = 'nextPageToken,files(id,name,mimeType,size,starred,modifiedTime,thumbnailLink,webViewLink,webContentLink,parents,capabilities(canDelete,canRename,canShare))';
    const rawFiles = [];
    let pageToken = '';
    let pageCount = 0;

    do {
      const url = new URL('https://www.googleapis.com/drive/v3/files');
      url.searchParams.set('pageSize', '200');
      url.searchParams.set('fields', fields);
      url.searchParams.set('q', 'trashed = false');
      url.searchParams.set('orderBy', 'folder,name');
      if (pageToken) url.searchParams.set('pageToken', pageToken);

      const res = await fetch(url.toString(), {
        headers: { Authorization: `Bearer ${accessToken}` }
      });

      if (!res.ok) {
        throw await this._parseGDriveError(res, 'list Google Drive files');
      }

      const data = await res.json();
      if (Array.isArray(data.files)) {
        rawFiles.push(...data.files);
      }
      pageToken = data.nextPageToken || '';
      pageCount++;
    } while (pageToken && pageCount < 5);

    return this._buildGDriveTree(rawFiles, providerId);
  }

  async searchGDriveFiles(accessToken, query, providerId) {
    if (!accessToken) {
      throw new CloudApiError('Google Drive sign-in required.', 'EXPIRED_TOKEN', 401);
    }

    const escapedQ = String(query).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    const fields = 'files(id,name,mimeType,size,starred,modifiedTime,thumbnailLink,webViewLink,webContentLink,parents,capabilities(canDelete,canRename,canShare))';
    const url = new URL('https://www.googleapis.com/drive/v3/files');
    url.searchParams.set('pageSize', '100');
    url.searchParams.set('fields', fields);
    url.searchParams.set('q', `name contains '${escapedQ}' and trashed = false`);
    url.searchParams.set('orderBy', 'folder,modifiedTime desc');

    const res = await fetch(url.toString(), {
      headers: { Authorization: `Bearer ${accessToken}` }
    });

    if (!res.ok) {
      throw await this._parseGDriveError(res, 'search Google Drive');
    }

    const data = await res.json();
    return (data.files || []).map(f => this._mapGDriveFile(f, providerId, '/'));
  }

  _buildGDriveTree(rawFiles, providerId) {
    const folderById = new Map();
    rawFiles.forEach(f => {
      if (f.mimeType === 'application/vnd.google-apps.folder') {
        folderById.set(f.id, f);
      }
    });

    const pathCache = new Map();
    const resolvePath = (folderId, visited = new Set()) => {
      if (!folderId || !folderById.has(folderId)) return '/';
      if (pathCache.has(folderId)) return pathCache.get(folderId);
      if (visited.has(folderId)) return '/';
      visited.add(folderId);

      const folder = folderById.get(folderId);
      const parentId = folder.parents?.[0];
      const parentPath = parentId ? resolvePath(parentId, visited) : '/';
      const fullPath = `${parentPath}${folder.name}/`;
      pathCache.set(folderId, fullPath);
      return fullPath;
    };

    return rawFiles.map(f => {
      const parentId = f.parents?.[0] || null;
      const path = parentId ? resolvePath(parentId) : '/';
      return this._mapGDriveFile(f, providerId, path);
    });
  }

  _mapGDriveFile(f, providerId, path = '/') {
    let type = 'document';
    const mime = f.mimeType || '';
    if (mime === 'application/vnd.google-apps.folder') type = 'folder';
    else if (mime.startsWith('image/')) type = 'image';
    else if (mime.startsWith('video/')) type = 'video';
    else if (mime.startsWith('audio/')) type = 'audio';
    else if (f.name?.match(/\.(js|ts|py|html|css|json|cpp|c|cs|java|rb|go|rs|md|txt)$/i)) type = 'code';
    else if (f.name?.match(/\.(zip|tar|gz|7z|rar)$/i)) type = 'archive';

    return {
      id: `gdrive_${providerId}_${f.id}`,
      driveId: f.id,
      parentDriveId: f.parents?.[0] || 'root',
      name: f.name,
      type,
      mimeType: mime,
      sizeBytes: parseInt(f.size || '0', 10) || 0,
      providerId,
      path,
      starred: Boolean(f.starred),
      lastModified: f.modifiedTime || new Date().toISOString(),
      previewUrl: f.thumbnailLink || null,
      webViewLink: f.webViewLink || null,
      downloadUrl: f.webContentLink || null,
      capabilities: f.capabilities || {}
    };
  }

  /* ────────────────────────────────────────────────────────
     GOOGLE DRIVE — Upload (Resumable Upload with Progress)
  ──────────────────────────────────────────────────────── */

  async uploadGDriveFile(accessToken, file, parentDriveId = 'root', providerId, onProgress = null) {
    if (!accessToken) {
      throw new CloudApiError('Google Drive sign-in required.', 'EXPIRED_TOKEN', 401);
    }

    const metadata = {
      name: file.name,
      parents: [parentDriveId || 'root']
    };

    // Step 1: Initiate resumable upload session
    const initRes = await fetch(
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,mimeType,size,starred,modifiedTime,thumbnailLink,webViewLink,webContentLink,parents,capabilities(canDelete,canRename,canShare)',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json; charset=UTF-8',
          'X-Upload-Content-Type': file.type || 'application/octet-stream',
          'X-Upload-Content-Length': String(file.size)
        },
        body: JSON.stringify(metadata)
      }
    );

    if (!initRes.ok) {
      throw await this._parseGDriveError(initRes, `start upload for "${file.name}"`);
    }

    const uploadUrl = initRes.headers.get('Location');
    if (!uploadUrl) {
      throw new CloudApiError('Google Drive did not return an upload URL.', 'API_ERROR', 500);
    }

    // Step 2: Upload bytes via XHR for real progress events
    const uploadedData = await new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('PUT', uploadUrl, true);
      xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');

      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable && typeof onProgress === 'function') {
          onProgress(ev.loaded, ev.total);
        }
      };

      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          try {
            resolve(JSON.parse(xhr.responseText));
          } catch {
            reject(new CloudApiError('Invalid JSON returned after Google Drive upload.', 'API_ERROR', xhr.status));
          }
        } else {
          let errMsg = `Upload failed (HTTP ${xhr.status})`;
          let code = 'API_ERROR';
          try {
            const parsed = JSON.parse(xhr.responseText);
            const reason = parsed?.error?.errors?.[0]?.reason || '';
            if (xhr.status === 401) code = 'EXPIRED_TOKEN';
            else if (xhr.status === 429 || reason.includes('RateLimit')) code = 'RATE_LIMIT';
            else if (xhr.status === 507 || reason === 'storageQuotaExceeded') code = 'STORAGE_FULL';
            else if (xhr.status === 413) code = 'FILE_TOO_LARGE';
            errMsg = parsed?.error?.message || errMsg;
          } catch {}
          reject(new CloudApiError(errMsg, code, xhr.status));
        }
      };

      xhr.onerror = () => reject(new CloudApiError('Network error while uploading to Google Drive.', 'NETWORK_ERROR', 0));
      xhr.send(file);
    });

    return this._mapGDriveFile(uploadedData, providerId, '/');
  }

  /* ────────────────────────────────────────────────────────
     GOOGLE DRIVE — Download (Binary + Google Docs Export)
  ──────────────────────────────────────────────────────── */

  _getGDriveExportSpec(mimeType, name) {
    const map = {
      'application/vnd.google-apps.document': {
        mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        ext: '.docx'
      },
      'application/vnd.google-apps.spreadsheet': {
        mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        ext: '.xlsx'
      },
      'application/vnd.google-apps.presentation': {
        mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        ext: '.pptx'
      },
      'application/vnd.google-apps.drawing': {
        mime: 'image/png',
        ext: '.png'
      }
    };
    const spec = map[mimeType];
    if (!spec) return null;
    const filename = name.endsWith(spec.ext) ? name : `${name}${spec.ext}`;
    return { mime: spec.mime, filename };
  }

  async downloadGDriveFile(accessToken, file, onProgress = null) {
    if (!accessToken) {
      throw new CloudApiError('Google Drive sign-in required.', 'EXPIRED_TOKEN', 401);
    }

    const isGoogleApp = (file.mimeType || '').startsWith('application/vnd.google-apps.');
    let url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.driveId)}?alt=media`;
    let outName = file.name;

    if (isGoogleApp) {
      const exportSpec = this._getGDriveExportSpec(file.mimeType, file.name);
      if (!exportSpec) {
        throw new CloudApiError(`Google file type "${file.mimeType}" cannot be exported directly.`, 'API_ERROR', 400);
      }
      url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.driveId)}/export?mimeType=${encodeURIComponent(exportSpec.mime)}`;
      outName = exportSpec.filename;
    }

    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` }
    });

    if (!res.ok) {
      throw await this._parseGDriveError(res, `download "${file.name}"`);
    }

    const total = parseInt(res.headers.get('Content-Length') || String(file.sizeBytes || 0), 10) || 0;

    if (res.body && typeof onProgress === 'function') {
      const reader = res.body.getReader();
      const chunks = [];
      let loaded = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        loaded += value.byteLength;
        onProgress(loaded, total || loaded);
      }
      return { blob: new Blob(chunks, { type: res.headers.get('Content-Type') || file.mimeType || 'application/octet-stream' }), filename: outName };
    }

    const blob = await res.blob();
    return { blob, filename: outName };
  }

  /* ────────────────────────────────────────────────────────
     GOOGLE DRIVE — Create Folder, Rename, Move, Star, Delete, Share
  ──────────────────────────────────────────────────────── */

  async createGDriveFolder(accessToken, name, parentDriveId = 'root', providerId, path = '/') {
    if (!accessToken) {
      throw new CloudApiError('Google Drive sign-in required.', 'EXPIRED_TOKEN', 401);
    }

    const res = await fetch(
      'https://www.googleapis.com/drive/v3/files?fields=id,name,mimeType,size,starred,modifiedTime,parents,capabilities(canDelete,canRename,canShare)',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          name,
          mimeType: 'application/vnd.google-apps.folder',
          parents: [parentDriveId || 'root']
        })
      }
    );

    if (!res.ok) {
      throw await this._parseGDriveError(res, `create folder "${name}"`);
    }

    const created = await res.json();
    return this._mapGDriveFile(created, providerId, path);
  }

  async renameGDriveFile(accessToken, driveId, newName) {
    if (!accessToken) {
      throw new CloudApiError('Google Drive sign-in required.', 'EXPIRED_TOKEN', 401);
    }

    const res = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveId)}?fields=id,name,modifiedTime`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ name: newName })
      }
    );

    if (!res.ok) {
      throw await this._parseGDriveError(res, `rename file to "${newName}"`);
    }
    return await res.json();
  }

  async moveGDriveFile(accessToken, driveId, oldParentId, newParentId) {
    if (!accessToken) {
      throw new CloudApiError('Google Drive sign-in required.', 'EXPIRED_TOKEN', 401);
    }

    const url = new URL(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveId)}`);
    url.searchParams.set('addParents', newParentId || 'root');
    if (oldParentId) url.searchParams.set('removeParents', oldParentId);
    url.searchParams.set('fields', 'id,parents,modifiedTime');

    const res = await fetch(url.toString(), {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${accessToken}` }
    });

    if (!res.ok) {
      throw await this._parseGDriveError(res, 'move item');
    }
    return await res.json();
  }

  async setGDriveStarred(accessToken, driveId, starred) {
    if (!accessToken) {
      throw new CloudApiError('Google Drive sign-in required.', 'EXPIRED_TOKEN', 401);
    }

    const res = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveId)}?fields=id,starred,modifiedTime`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ starred: Boolean(starred) })
      }
    );

    if (!res.ok) {
      throw await this._parseGDriveError(res, 'update starred status');
    }
    return await res.json();
  }

  async deleteGDriveFile(accessToken, driveId) {
    if (!accessToken) {
      throw new CloudApiError('Google Drive sign-in required.', 'EXPIRED_TOKEN', 401);
    }

    const res = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveId)}`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${accessToken}` }
      }
    );

    if (!res.ok && res.status !== 204) {
      throw await this._parseGDriveError(res, 'delete item');
    }
    return true;
  }

  async shareGDriveFile(accessToken, driveId) {
    if (!accessToken) {
      throw new CloudApiError('Google Drive sign-in required.', 'EXPIRED_TOKEN', 401);
    }

    const permRes = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveId)}/permissions`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ role: 'reader', type: 'anyone' })
      }
    );

    if (!permRes.ok) {
      throw await this._parseGDriveError(permRes, 'create share link');
    }

    const fileRes = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveId)}?fields=webViewLink`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );

    if (!fileRes.ok) {
      throw await this._parseGDriveError(fileRes, 'read share link');
    }

    const data = await fileRes.json();
    if (!data.webViewLink) {
      throw new CloudApiError('Google Drive did not return a share link for this item.', 'API_ERROR', 500);
    }
    return data.webViewLink;
  }
}

const cloudIntegrator = new CloudIntegrator();
