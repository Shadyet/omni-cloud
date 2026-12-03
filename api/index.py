import sys
from pathlib import Path

# Expose omnicloud/ on sys.path so `backend.*` imports resolve on Vercel.
OMNICLOUD_DIR = Path(__file__).resolve().parent.parent / "omnicloud"
if str(OMNICLOUD_DIR) not in sys.path:
    sys.path.insert(0, str(OMNICLOUD_DIR))

from backend.app import create_app

app = create_app()
