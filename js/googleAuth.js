/* ==========================================================================
   OmniCloud - Optional Google Drive Client Auth Helper (No hardcoded secrets)
   ========================================================================== */

const OMNICLOUD_GOOGLE_CLIENT_ID = '';

class GoogleDriveAuth {
  constructor() {
    this.tokenClient       = null;
    this.accessToken       = null;
    this.onSuccessCallback = null;
    this.onErrorCallback   = null;
    this.SCOPE = 'https://www.googleapis.com/auth/drive.readonly ' +
                 'https://www.googleapis.com/auth/drive.metadata.readonly ' +
                 'https://www.googleapis.com/auth/userinfo.email ' +
                 'https://www.googleapis.com/auth/userinfo.profile';
  }

  getClientId() {
    if (OMNICLOUD_GOOGLE_CLIENT_ID) return OMNICLOUD_GOOGLE_CLIENT_ID;
    return localStorage.getItem('omnicloud_gdrive_client_id') || '';
  }
  setClientId(id) {
    localStorage.setItem('omnicloud_gdrive_client_id', id.trim());
    this.tokenClient = null;
  }
  hasClientId() { return !!this.getClientId(); }

  init() {
    const clientId = this.getClientId();
    if (!clientId || !window.google?.accounts?.oauth2) return false;
    try {
      this.tokenClient = google.accounts.oauth2.initTokenClient({
        client_id: clientId,
        scope:     this.SCOPE,
        callback:  (resp) => {
          if (resp?.access_token) this._handleSuccess(resp.access_token);
          else if (this.onErrorCallback) this.onErrorCallback('No token in response');
        },
        error_callback: (err) => {
          if (this.onErrorCallback) this.onErrorCallback(err?.message || 'cancelled');
        }
      });
      return true;
    } catch (e) {
      return false;
    }
  }

  signIn(onSuccess, onError) {
    this.onSuccessCallback = onSuccess;
    this.onErrorCallback   = onError;

    if (!this.hasClientId()) {
      this._showAuthorizationScreen(() => this._requestToken());
      return;
    }
    this._requestToken();
  }

  _requestToken() {
    if (!this.tokenClient) this.init();
    if (this.tokenClient) {
      try {
        this.tokenClient.requestAccessToken({ prompt: 'select_account' });
        return;
      } catch (e) {}
    }
    this._openImplicitPopup();
  }

  _openImplicitPopup() {
    const id  = this.getClientId();
    const uri = encodeURIComponent(`${location.origin}/oauth_callback.html`);
    const sc  = encodeURIComponent(this.SCOPE);
    const url = `https://accounts.google.com/o/oauth2/v2/auth?client_id=${encodeURIComponent(id)}&redirect_uri=${uri}&response_type=token&scope=${sc}&prompt=select_account`;
    const w = 520, h = 640,
          l = Math.round(screen.width  / 2 - w / 2),
          t = Math.round(screen.height / 2 - h / 2);
    window.open(url, 'GDriveAuth', `width=${w},height=${h},left=${l},top=${t}`);
  }

  _handleSuccess(token) {
    this.accessToken = token;
    if (this.onSuccessCallback) this.onSuccessCallback(token);
  }

  _showAuthorizationScreen(onAuthorized) {
    document.getElementById('gauth-screen')?.remove();

    const safeOrigin = escapeHtml(location.origin);
    const el = document.createElement('div');
    el.id = 'gauth-screen';
    el.className = 'modal-overlay active';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-labelledby', 'gauth-title');
    el.innerHTML = `
      <div class="modal-card" style="max-width: 430px;">
        <div class="modal-header">
          <h3 class="modal-title" id="gauth-title">
            <i class="ph ph-google-logo" aria-hidden="true"></i> Connect Google Drive
          </h3>
          <button type="button" class="modal-close" id="gauth-close-btn" aria-label="Close dialog">
            <i class="ph ph-x" aria-hidden="true"></i>
          </button>
        </div>
        <div class="modal-body">
          <div class="modal-info-banner">
            Enter your own Google OAuth Web Client ID, or cancel and use Demo Sign-In.
            Redirect URI: <code style="font-family: monospace;">${safeOrigin}/oauth_callback.html</code>
          </div>
          <div class="form-group">
            <label class="form-label" for="gauth-client-input">Google OAuth Client ID</label>
            <input id="gauth-client-input" class="form-control form-input" type="text" placeholder="123456789-xxxx.apps.googleusercontent.com" autocomplete="off" spellcheck="false" />
            <div class="form-error-msg" id="gauth-error">Please enter a valid Google OAuth Client ID.</div>
          </div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" id="gauth-cancel-btn">Cancel</button>
          <button type="button" class="btn btn-primary" id="gauth-authorize-btn">Authorize</button>
        </div>
      </div>
    `;

    document.body.appendChild(el);
    setTimeout(() => el.querySelector('#gauth-client-input')?.focus(), 100);

    const close = () => el.remove();
    el.querySelector('#gauth-cancel-btn').onclick = close;
    el.querySelector('#gauth-close-btn').onclick = close;
    el.addEventListener('click', (e) => { if (e.target === el) close(); });

    el.querySelector('#gauth-authorize-btn').onclick = () => {
      const val = el.querySelector('#gauth-client-input').value.trim();
      const err = el.querySelector('#gauth-error');
      if (!val || !val.includes('.apps.googleusercontent.com')) {
        err.style.display = 'block';
        el.querySelector('#gauth-client-input').focus();
        return;
      }
      err.style.display = 'none';
      this.setClientId(val);
      el.remove();
      if (onAuthorized) onAuthorized();
    };

    el.querySelector('#gauth-client-input').onkeydown = (e) => {
      if (e.key === 'Enter') el.querySelector('#gauth-authorize-btn').click();
      if (e.key === 'Escape') close();
    };
  }
}

window.addEventListener('message', (ev) => {
  if (ev.origin !== location.origin) return;
  if (ev.data?.type === 'OMNICLOUD_OAUTH_TOKEN' && ev.data.access_token) {
    googleDriveAuth.accessToken = ev.data.access_token;
    if (googleDriveAuth.onSuccessCallback) {
      googleDriveAuth.onSuccessCallback(ev.data.access_token);
    }
  }
});

const googleDriveAuth = new GoogleDriveAuth();
window.addEventListener('load', () => {
  if (window.google?.accounts?.oauth2) googleDriveAuth.init();
});
