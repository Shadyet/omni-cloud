/* ==========================================================================
   OmniCloud - Demo Cross-Cloud Transfer Queue
   ========================================================================== */

class TransferEngine {
  constructor() {
    this.activeIntervals = {};
  }

  init() {
    // Mark any leftover in-progress transfers from a previous page session as interrupted
    const transfers = storageEngine.getTransfers();
    let changed = false;
    transfers.forEach(t => {
      if (t.status === 'in_progress') {
        t.status = 'interrupted';
        changed = true;
      }
    });
    if (changed) storageEngine.saveTransfers(transfers);

    this.bindEvents();
    this.renderQueue();
  }

  bindEvents() {
    const launchBtn = document.getElementById('launch-transfer-btn');
    if (launchBtn) {
      launchBtn.addEventListener('click', () => this.initiateTransferFromInputs());
    }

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

  initiateTransferFromInputs() {
    const fileSelect = document.getElementById('transfer-file-select');
    const sourceSelect = document.getElementById('transfer-source-select');
    const destSelect = document.getElementById('transfer-dest-select');

    if (!fileSelect || !sourceSelect || !destSelect) return;

    const fileId = fileSelect.value;
    const sourceProvider = sourceSelect.value;
    const destProvider = destSelect.value;

    if (!fileId) {
      app.showToast('Please select a file to transfer.', 'warning');
      return;
    }

    if (!sourceProvider || !destProvider) {
      app.showToast('Connect at least two demo cloud accounts to transfer between providers.', 'warning');
      return;
    }

    if (sourceProvider === destProvider) {
      app.showToast('Source and destination providers must be different.', 'warning');
      return;
    }

    const file = storageEngine.getFiles().find(f => f.id === fileId);
    if (!file) {
      app.showToast('Selected file was not found.', 'warning');
      return;
    }

    this.startTransfer(file, sourceProvider, destProvider);
  }

  startTransfer(file, sourceProvider, destProvider) {
    const transferId = 'tr-' + Date.now();
    const transferItem = {
      id: transferId,
      fileName: file.name,
      fileId: file.id,
      sourceProvider: sourceProvider,
      destProvider: destProvider,
      sizeBytes: file.sizeBytes,
      progress: 0,
      status: 'in_progress',
      timestamp: new Date().toISOString(),
      speedMbps: (Math.random() * 40 + 20).toFixed(1)
    };

    storageEngine.addTransfer(transferItem);
    app.showToast(`Demo transfer started: ${file.name}`);
    this.renderQueue();

    let progress = 0;
    const interval = setInterval(async () => {
      progress += Math.floor(Math.random() * 18) + 12;
      if (progress >= 100) {
        progress = 100;
        clearInterval(interval);
        delete this.activeIntervals[transferId];

        storageEngine.updateTransferProgress(transferId, 100, 'completed');

        const providers = storageEngine.getProviders();
        const destP = providers.find(p => p.id === destProvider);
        const existingBlob = await storageEngine.getFileBlob(file.id);

        const transferredFile = {
          ...file,
          id: 'f-migrated-' + Date.now() + '-' + Math.random().toString(36).substr(2, 4),
          providerId: destProvider,
          name: file.name,
          lastModified: new Date().toISOString(),
          tags: [...(file.tags || []), 'Transferred']
        };

        storageEngine.addFile(transferredFile, existingBlob);

        if (destP) {
          destP.fileCount = (destP.fileCount || 0) + 1;
          const addedGB = (file.sizeBytes || 0) / 1073741824;
          destP.usedStorageGB = parseFloat(((parseFloat(destP.usedStorageGB) || 0) + addedGB).toFixed(3));
          storageEngine.saveProviders(providers);
        }

        app.showToast(`Demo transfer completed to ${destP ? destP.name : destProvider}.`, 'success');

        app.renderProviders();
        app.populateTransferSelects();
        ChartEngine.renderStorageDonutChart('storage-donut-chart', storageEngine.getProviders());
        ChartEngine.renderFileTypeBreakdown('file-type-breakdown-chart', storageEngine.getFiles());
        fileManager.render();
        app.updateHeaderStorageStats();
      } else {
        storageEngine.updateTransferProgress(transferId, progress, 'in_progress');
      }
      this.renderQueue();
    }, 350);

    this.activeIntervals[transferId] = interval;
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
          <p class="state-box-title">No demo transfers yet</p>
          <p class="state-box-text">Select a file and two providers on the left to simulate a cross-cloud transfer.</p>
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

      let statusHtml = `${pct}% (${escapeHtml(t.speedMbps)} MB/s demo)`;
      let statusCls = '';
      let fillCls = '';
      if (t.status === 'completed') {
        statusHtml = '<i class="ph ph-check-circle" aria-hidden="true"></i> Completed (Demo)';
        statusCls = 'completed';
        fillCls = 'completed';
      } else if (t.status === 'interrupted') {
        statusHtml = 'Interrupted';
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
