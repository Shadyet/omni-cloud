/* ==========================================================================
   OmniCloud - Clean SVG Analytics & Storage Breakdown Charts
   ========================================================================== */

class ChartEngine {
  static renderStorageDonutChart(containerId, providers) {
    const container = document.getElementById(containerId);
    if (!container) return;

    const connectedProviders = providers.filter(p => p.status === 'connected');
    if (connectedProviders.length === 0) {
      container.innerHTML = `
        <div class="state-box" style="width: 100%; padding: 24px;">
          <i class="ph ph-chart-donut" aria-hidden="true"></i>
          <p class="state-box-title">No storage data yet</p>
          <p class="state-box-text">Connect a demo cloud drive to preview storage distribution.</p>
        </div>
      `;
      return;
    }

    const totalGB = connectedProviders.reduce((acc, p) => acc + (parseFloat(p.totalStorageGB) || 0), 0);
    const usedGB = connectedProviders.reduce((acc, p) => acc + (parseFloat(p.usedStorageGB) || 0), 0);
    const usedPercentage = totalGB > 0 ? Math.min(100, Math.round((usedGB / totalGB) * 100)) : 0;

    const size = 176;
    const strokeWidth = 18;
    const radius = (size - strokeWidth) / 2;
    const circumference = 2 * Math.PI * radius;

    let strokeDashAccumulator = 0;
    let svgArcs = '';
    const palette = ['var(--accent)', '#3B82F6', '#0D9488', '#D97706', '#6366F1'];

    const legendItems = connectedProviders.map((p, idx) => {
      const pUsed = parseFloat(p.usedStorageGB) || 0;
      const pTotal = parseFloat(p.totalStorageGB) || 0;
      const providerPercentage = totalGB > 0 ? pUsed / totalGB : 0;
      const dashArray = providerPercentage * circumference;
      const strokeDashoffset = -strokeDashAccumulator;
      strokeDashAccumulator += dashArray;
      const safeColor = palette[idx % palette.length];
      const safeName = escapeHtml(p.name || 'Drive');

      svgArcs += `
        <circle
          cx="${size / 2}"
          cy="${size / 2}"
          r="${radius}"
          fill="transparent"
          stroke="${safeColor}"
          stroke-width="${strokeWidth}"
          stroke-dasharray="${dashArray} ${Math.max(0, circumference - dashArray)}"
          stroke-dashoffset="${strokeDashoffset}"
        >
          <title>${safeName}: ${pUsed.toFixed(2)} GB used (demo)</title>
        </circle>
      `;

      return `
        <div class="donut-legend-item">
          <span class="donut-legend-swatch" style="background-color: ${safeColor};"></span>
          <span>${safeName} (${pUsed.toFixed(1)} / ${pTotal.toFixed(1)} GB)</span>
        </div>
      `;
    }).join('');

    container.innerHTML = `
      <div class="donut-layout">
        <div style="position: relative; display: inline-flex; align-items: center; justify-content: center;">
          <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" style="transform: rotate(-90deg);" role="img" aria-label="Storage distribution donut chart: ${usedPercentage}% used">
            <circle
              cx="${size / 2}"
              cy="${size / 2}"
              r="${radius}"
              fill="transparent"
              stroke="var(--track-bg)"
              stroke-width="${strokeWidth}"
            />
            ${svgArcs}
          </svg>
          <div style="position: absolute; text-align: center; display: flex; flex-direction: column; align-items: center;">
            <span style="font-size: 1.5rem; font-weight: 700; line-height: 1; color: var(--text-main);">${usedPercentage}%</span>
            <span style="font-size: 0.72rem; color: var(--text-muted); font-weight: 600; margin-top: 4px;">Used (Demo)</span>
          </div>
        </div>
        <div class="donut-legend">${legendItems}</div>
      </div>
    `;
  }

  static renderFileTypeBreakdown(containerId, files) {
    const container = document.getElementById(containerId);
    if (!container) return;

    const categories = {
      document: { name: 'Documents & PDFs', icon: 'ph-file-pdf', bytes: 0 },
      video: { name: 'Videos & Media', icon: 'ph-video', bytes: 0 },
      image: { name: 'Photos & Graphics', icon: 'ph-image', bytes: 0 },
      code: { name: 'Source Code & Scripts', icon: 'ph-code', bytes: 0 },
      audio: { name: 'Music & Audio', icon: 'ph-music-notes', bytes: 0 },
      archive: { name: 'Archives', icon: 'ph-file-zip', bytes: 0 }
    };

    let totalBytes = 0;
    files.forEach(f => {
      const sz = f.sizeBytes || 0;
      totalBytes += sz;
      if (categories[f.type]) {
        categories[f.type].bytes += sz;
      }
    });

    if (files.length === 0) {
      container.innerHTML = `
        <div class="state-box" style="width: 100%; padding: 24px;">
          <i class="ph ph-files" aria-hidden="true"></i>
          <p class="state-box-title">No files indexed</p>
          <p class="state-box-text">Upload a file or connect a demo account to view type breakdown.</p>
        </div>
      `;
      return;
    }

    const denom = totalBytes > 0 ? totalBytes : 1;
    let html = '<div class="category-bars">';
    Object.values(categories).forEach(cat => {
      const percentage = Math.round((cat.bytes / denom) * 100);
      const formattedSize = ChartEngine.formatBytes(cat.bytes);

      html += `
        <div class="category-bar-item">
          <div class="category-info">
            <div class="category-name">
              <div class="category-icon" aria-hidden="true">
                <i class="ph ${cat.icon}"></i>
              </div>
              <span>${cat.name}</span>
            </div>
            <div style="font-weight: 600;">${formattedSize} <span style="font-size: 0.78rem; color: var(--text-muted);">(${percentage}%)</span></div>
          </div>
          <div class="progress-bar-container">
            <div class="progress-bar-fill" style="width: ${percentage}%;"></div>
          </div>
        </div>
      `;
    });
    html += '</div>';

    container.innerHTML = html;
  }

  static formatBytes(bytes, decimals = 1) {
    if (!bytes || bytes === 0) return '0 B';
    const k = 1024;
    const dm = decimals < 0 ? 0 : decimals;
    const sizes = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
  }
}
