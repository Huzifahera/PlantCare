import json
import threading
from datetime import datetime, timezone
from pathlib import Path

from django.conf import settings
from django.contrib.auth.hashers import check_password, make_password

_STORE_LOCK = threading.Lock()


def get_users_file_path() -> Path:
    """Return the configured path to the local JSON user store."""
    configured = getattr(settings, 'USERS_JSON_PATH', None)
    if configured:
        return Path(configured)
    return Path(settings.BASE_DIR) / 'users.json'


def load_users() -> list[dict]:
    """Load registered user records from the local JSON file."""
    path = get_users_file_path()
    if not path.exists():
        return []
    try:
        raw = path.read_text(encoding='utf-8').strip()
        if not raw:
            return []
        data = json.loads(raw)
        return data if isinstance(data, list) else []
    except (OSError, json.JSONDecodeError):
        return []


def save_users(users: list[dict]) -> None:
    """Persist user records safely to the local JSON file."""
    path = get_users_file_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(users, indent=2), encoding='utf-8')


def find_user_by_username(username: str) -> dict | None:
    """Find a user record by username (case-insensitive)."""
    target = (username or '').strip().lower()
    if not target:
        return None
    with _STORE_LOCK:
        for user in load_users():
            if (user.get('username') or '').strip().lower() == target:
                return user
    return None


def find_user_by_email(email: str) -> dict | None:
    """Find a user record by email (case-insensitive)."""
    target = (email or '').strip().lower()
    if not target:
        return None
    with _STORE_LOCK:
        for user in load_users():
            if (user.get('email') or '').strip().lower() == target:
                return user
    return None


def create_json_user(username: str, email: str, raw_password: str) -> dict:
    """Create and persist a new user with a hashed password in the JSON file."""
    clean_username = (username or '').strip()
    clean_email = (email or '').strip().lower()

    with _STORE_LOCK:
        users = load_users()
        for existing in users:
            if (existing.get('username') or '').strip().lower() == clean_username.lower():
                raise ValueError('A user with that username already exists.')
            if clean_email and (existing.get('email') or '').strip().lower() == clean_email:
                raise ValueError('A user with this email address already exists.')

        next_id = max((int(u.get('id', 0)) for u in users), default=0) + 1
        record = {
            'id': next_id,
            'username': clean_username,
            'email': clean_email,
            'password_hash': make_password(raw_password),
            'created_at': datetime.now(timezone.utc).isoformat(),
        }
        users.append(record)
        save_users(users)
        return record


def verify_json_credentials(username: str, raw_password: str) -> dict | None:
    """Verify username and password against the hashed credentials in the JSON file."""
    clean_username = (username or '').strip().lower()
    if not clean_username or not raw_password:
        return None

    with _STORE_LOCK:
        for user in load_users():
            if (user.get('username') or '').strip().lower() == clean_username:
                stored_hash = user.get('password_hash') or ''
                if stored_hash and check_password(raw_password, stored_hash):
                    return user
                return None
    return None
