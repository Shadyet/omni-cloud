/* ==========================================================================
   OmniCloud - Google Drive Auth (Google Identity Services — no client secret)
   ========================================================================== */

const OMNICLOUD_GOOGLE_CLIENT_ID = '533884227066-4dv87arq7vrar2tqg571svv83nvkr3b8.apps.googleusercontent.com';

class GoogleDriveAuth {
  constructor() {
    this.tokenClient = null;
    this.accessToken = null;
    this.expiresAt = 0;
    this.onSuccessCallback = null;
    this.onErrorCallback = null;
    // Narrowest single scope that allows listing, uploading, downloading, renaming, deleting, and sharing Drive files
    this.SCOPE = 'https://www.googleapis.com/auth/drive';
  }

  getClientId() {
    const custom = localStorage.getItem('omnicloud_gdrive_client_id') || '';
    return custom || OMNICLOUD_GOOGLE_CLIENT_ID;
  }

  setClientId(id) {
    localStorage.setItem('omnicloud_gdrive_client_id', id.trim());
    this.tokenClient = null;
  }

  hasClientId() {
    return !!this.getClientId();
  }

  init() {
    const clientId = this.getClientId();
    if (!clientId || !window.google?.accounts?.oauth2) return false;
    try {
      this.tokenClient = google.accounts.oauth2.initTokenClient({
        client_id: clientId,
        scope: this.SCOPE,
        callback: (resp) => {
          if (resp?.error) {
            if (this.onErrorCallback) {
              this.onErrorCallback(resp.error_description || resp.error || 'Google sign-in failed.');
            }
            return;
          }
          if (resp?.access_token) {
            const expiresInSec = parseInt(resp.expires_in, 10) || 3600;
            this.expiresAt = Date.now() + expiresInSec * 1000;
            this._handleSuccess(resp.access_token, this.expiresAt);
          } else if (this.onErrorCallback) {
            this.onErrorCallback('No access token returned by Google.');
          }
        },
        error_callback: (err) => {
          const msg = err?.type === 'popup_closed'
            ? 'Sign-in popup was closed before completing authorization.'
            : (err?.message || 'Google sign-in was cancelled or blocked.');
          if (this.onErrorCallback) this.onErrorCallback(msg);
        }
      });
      return true;
    } catch (e) {
      return false;
    }
  }

  signIn(onSuccess, onError, loginHint = '') {
    this.onSuccessCallback = onSuccess;
    this.onErrorCallback = onError;

    if (!this.hasClientId()) {
      if (onError) onError('Google Client ID is not configured.');
      return;
    }

    if (!window.google?.accounts?.oauth2) {
      if (onError) onError('Google Identity Services script has not loaded yet. Check your connection and try again.');
      return;
    }

    if (!this.tokenClient) this.init();
    if (!this.tokenClient) {
      if (onError) onError('Could not initialize Google sign-in.');
      return;
    }

    try {
      const opts = { prompt: 'select_account consent' };
      if (loginHint) opts.hint = loginHint;
      this.tokenClient.requestAccessToken(opts);
    } catch (e) {
      if (onError) onError(e?.message || 'Failed to open Google sign-in popup.');
    }
  }

  _handleSuccess(token, expiresAt) {
    this.accessToken = token;
    if (this.onSuccessCallback) this.onSuccessCallback(token, expiresAt);
  }
}

const googleDriveAuth = new GoogleDriveAuth();
window.addEventListener('load', () => {
  if (window.google?.accounts?.oauth2) googleDriveAuth.init();
});
