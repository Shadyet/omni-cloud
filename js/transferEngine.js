/* ==========================================================================
   OmniCloud - Real Cross-Cloud Copy / Move Queue
   Streams real bytes from source provider, uploads to destination, and deletes
   the source item ONLY after confirmed copy + user move confirmation.
   ========================================================================== */

class TransferEngine {
  init() {
    const transfers = storageEngine.getTransfers();
    let changed = false;
    transfers.forEach(t => {
      if (t.status === 'in_progress') {
        t.status = 'interrupted';
        t.error = 'Interrupted by page reload.';
        changed = true;
      }
    });
    if (changed) storageEngine.saveTransfers(transfers);

    this.bindEvents();
    this.renderQueue();
  }

  bindEvents() {
    document.getElementById('launch-transfer-btn')?.addEventListener('click', () => {
      this.initiateTransferFromInputs();
    });

    const fileSelect = document.getElementById('transfer-file-select');
    const sourceSelect = document.getElementById('transfer-source-select');
    const destSelect = document.getElementById('transfer-dest-select');

    if (fileSelect && sourceSelect) {
      fileSelect.addEventListener('change', () => {
        const file = storageEngine.getFiles().find(f => f.id === fileSelect.value);
        if (file && Array.from(sourceSelect.options).some(o => o.value === file.providerId)) {
          sourceSelect.value = file.providerId;
          if (destSelect && destSelect.value === sourceSelect.value && destSelect.options.length > 1) {
            const alt = Array.from(destSelect.options).find(o => o.value !== sourceSelect.value);
            if (alt) destSelect.value = alt.value;
          }
        }
      });
    }
  }

  async initiateTransferFromInputs() {
    const fileSelect = document.getElementById('transfer-file-select');
    const sourceSelect = document.getElementById('transfer-source-select');
    const destSelect = document.getElementById('transfer-dest-select');
    const modeSelect = document.getElementById('transfer-mode-select');

    if (!fileSelect || !sourceSelect || !destSelect) return;

    const fileId = fileSelect.value;
    const sourceProviderId = sourceSelect.value;
    const destProviderId = destSelect.value;
    const mode = modeSelect ? modeSelect.value : 'copy';

    if (!fileId) {
      app.showToast('Select a file to transfer.', 'warning');
      return;
    }

    if (!sourceProviderId || !destProviderId) {
      app.showToast('Connect at least two cloud accounts to transfer between them.', 'warning');
      return;
    }

    if (sourceProviderId === destProviderId) {
      app.showToast('Source and destination accounts must be different.', 'warning');
      return;
    }

    const file = storageEngine.getFiles().find(f => f.id === fileId);
    if (!file) {
      app.showToast('Selected file was not found.', 'warning');
      return;
    }

    if (mode === 'move') {
      const ok = confirm(`Move "${file.name}"? It will be copied to the destination and deleted from the source only after the copy succeeds.`);
      if (!ok) return;
    }

    await this.startTransfer(file, sourceProviderId, destProviderId, mode);
  }

  async startTransfer(file, sourceProviderId, destProviderId, mode = 'copy') {
    const srcToken = storageEngine.getValidToken(sourceProviderId);
    const destToken = storageEngine.getValidToken(destProviderId);

    if (!srcToken) {
      app.handleAuthError(sourceProviderId, 'Source account login expired. Reconnect it before transferring.');
      return;
    }
    if (!destToken) {
      app.handleAuthError(destProviderId, 'Destination account login expired. Reconnect it before transferring.');
      return;
    }

    const srcProvider = storageEngine.getProvider(sourceProviderId);
    const destProvider = storageEngine.getProvider(destProviderId);
    if (!srcProvider || !destProvider) return;

    const transferId = 'tr-' + Date.now();
    storageEngine.addTransfer({
      id: transferId,
      fileName: file.name,
      fileId: file.id,
      sourceProvider: sourceProviderId,
      destProvider: destProviderId,
      mode,
      sizeBytes: file.sizeBytes,
      progress: 0,
      status: 'in_progress',
      phase: 'Downloading from source...',
      timestamp: new Date().toISOString()
    });
    this.renderQueue();

    const launchBtn = document.getElementById('launch-transfer-btn');
    if (launchBtn) launchBtn.disabled = true;

    try {
      // 1. Download real bytes from source (0% -> 50%)
      let downloaded = null;
      if (srcProvider.type === 'gdrive') {
        downloaded = await cloudIntegrator.downloadGDriveFile(srcToken, file, (loaded, total) => {
          const pct = total > 0 ? Math.min(49, Math.round((loaded / total) * 50)) : 25;
          storageEngine.updateTransferProgress(transferId, pct, 'in_progress');
          this.renderQueue();
        });
      } else {
        throw new CloudApiError(`${srcProvider.type} transfer is not enabled yet.`, 'NOT_IMPLEMENTED', 400);
      }

      // 2. Upload real bytes to destination (50% -> 99%)
      const uploadFileObj = new File([downloaded.blob], downloaded.filename || file.name, {
        type: downloaded.blob.type || file.mimeType || 'application/octet-stream'
      });

      let createdDestFile = null;
      if (destProvider.type === 'gdrive') {
        createdDestFile = await cloudIntegrator.uploadGDriveFile(destToken, uploadFileObj, 'root', destProviderId, (loaded, total) => {
          const pct = total > 0 ? Math.min(99, 50 + Math.round((loaded / total) * 50)) : 75;
          storageEngine.updateTransferProgress(transferId, pct, 'in_progress');
          this.renderQueue();
        });
      } else {
        throw new CloudApiError(`${destProvider.type} transfer is not enabled yet.`, 'NOT_IMPLEMENTED', 400);
      }

      if (!createdDestFile || !createdDestFile.driveId) {
        throw new CloudApiError('Destination upload could not be confirmed.', 'API_ERROR', 500);
      }

      storageEngine.addFile(createdDestFile);

      // 3. Delete source ONLY after confirmed copy when mode === 'move'
      if (mode === 'move') {
        if (srcProvider.type === 'gdrive') {
          await cloudIntegrator.deleteGDriveFile(srcToken, file.driveId);
        }
        storageEngine.deleteFile(file.id);
      }

      storageEngine.updateTransferProgress(transferId, 100, 'completed');
      app.showToast(
        mode === 'move'
          ? `Moved "${file.name}" to ${destProvider.name}.`
          : `Copied "${file.name}" to ${destProvider.name}.`,
        'success'
      );

      await app.refreshProviderQuota(destProviderId);
      if (mode === 'move') await app.refreshProviderQuota(sourceProviderId);

      app.renderProviders();
      app.populateTransferSelects();
      ChartEngine.renderStorageDonutChart('storage-donut-chart', storageEngine.getProviders());
      ChartEngine.renderFileTypeBreakdown('file-type-breakdown-chart', storageEngine.getFiles());
      fileManager.render();
      app.updateHeaderStorageStats();
    } catch (err) {
      storageEngine.updateTransferProgress(transferId, 0, 'failed', err.message || 'Transfer failed.');
      if (err.code === 'EXPIRED_TOKEN') {
        app.showToast(err.message, 'error');
      } else {
        app.showToast(err.message || 'Transfer failed.', 'error');
      }
    } finally {
      if (launchBtn) launchBtn.disabled = false;
      this.renderQueue();
    }
  }

  renderQueue() {
    const queueContainer = document.getElementById('transfer-queue-container');
    if (!queueContainer) return;

    const transfers = storageEngine.getTransfers();
    const providers = storageEngine.getProviders();

    if (transfers.length === 0) {
      queueContainer.innerHTML = `
        <div class="state-box">
          <i class="ph ph-arrows-left-right" aria-hidden="true"></i>
          <p class="state-box-title">No transfers yet</p>
          <p class="state-box-text">Connect two cloud accounts and choose a file to copy or move.</p>
        </div>
      `;
      return;
    }

    queueContainer.innerHTML = transfers.map(t => {
      const srcP = providers.find(p => p.id === t.sourceProvider) || { name: t.sourceProvider, icon: 'ph-cloud' };
      const destP = providers.find(p => p.id === t.destProvider) || { name: t.destProvider, icon: 'ph-cloud' };
      const formattedSize = ChartEngine.formatBytes(t.sizeBytes);
      const safeFileName = escapeHtml(t.fileName);
      const safeSrcName = escapeHtml(srcP.name);
      const safeDestName = escapeHtml(destP.name);
      const safeSrcIcon = sanitizeIconClass(srcP.icon);
      const safeDestIcon = sanitizeIconClass(destP.icon);
      const pct = Math.max(0, Math.min(100, parseInt(t.progress, 10) || 0));

      let statusHtml = `${pct}%`;
      let statusCls = '';
      let fillCls = '';
      if (t.status === 'completed') {
        statusHtml = '<i class="ph ph-check-circle" aria-hidden="true"></i> Completed';
        statusCls = 'completed';
        fillCls = 'completed';
      } else if (t.status === 'failed' || t.status === 'interrupted') {
        statusHtml = escapeHtml(t.error || 'Failed');
        statusCls = 'interrupted';
      }

      return `
        <div class="queue-item">
          <div class="queue-item-header">
            <span>${safeFileName} (${formattedSize})</span>
            <span class="queue-status-text ${statusCls}">${statusHtml}</span>
          </div>

          <div class="queue-route">
            <span><i class="ph ${safeSrcIcon}" aria-hidden="true"></i> ${safeSrcName}</span>
            <i class="ph ph-arrow-right" aria-hidden="true"></i>
            <span><i class="ph ${safeDestIcon}" aria-hidden="true"></i> ${safeDestName}</span>
          </div>

          <div class="queue-progress-bar" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100" aria-label="Transfer progress for ${safeFileName}">
            <div class="queue-progress-fill ${fillCls}" style="width: ${pct}%;"></div>
          </div>
        </div>
      `;
    }).join('');
  }
}

const transferEngine = new TransferEngine();
