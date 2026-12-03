import os
import shutil
from pathlib import Path

# Base Paths
BASE_DIR = Path(__file__).resolve().parent.parent
BACKEND_DIR = Path(__file__).resolve().parent
BUNDLED_DATA_DIR = BACKEND_DIR / "data"

# Vercel serverless functions have a read-only filesystem except /tmp.
IS_VERCEL = os.environ.get("VERCEL") == "1" or bool(os.environ.get("VERCEL_ENV"))

if IS_VERCEL:
    DATA_DIR = Path(os.environ.get("OMNICLOUD_DATA_DIR", "/tmp/omnicloud_data"))
else:
    DATA_DIR = Path(os.environ.get("OMNICLOUD_DATA_DIR", str(BUNDLED_DATA_DIR)))

UPLOAD_DIR = DATA_DIR / "uploads"
DATABASE_PATH = DATA_DIR / "omnicloud.db"

# Ensure runtime directories exist
DATA_DIR.mkdir(parents=True, exist_ok=True)
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)

# On Vercel cold starts, seed /tmp with the bundled database and uploads if absent
if IS_VERCEL:
    bundled_db = BUNDLED_DATA_DIR / "omnicloud.db"
    if bundled_db.exists() and not DATABASE_PATH.exists():
        shutil.copy2(bundled_db, DATABASE_PATH)

    bundled_uploads = BUNDLED_DATA_DIR / "uploads"
    if bundled_uploads.exists():
        for src in bundled_uploads.iterdir():
            if src.is_file():
                dst = UPLOAD_DIR / src.name
                if not dst.exists():
                    shutil.copy2(src, dst)

# Server Config
HOST = os.environ.get("OMNICLOUD_HOST", "0.0.0.0")
PORT = int(os.environ.get("OMNICLOUD_PORT", 5000))
DEBUG = os.environ.get("OMNICLOUD_DEBUG", "False").lower() in ("true", "1")
SECRET_KEY = os.environ.get("OMNICLOUD_SECRET_KEY", "omnicloud-super-secret-key-2026")

# File Upload Limits
MAX_CONTENT_LENGTH = 500 * 1024 * 1024  # 500 MB
