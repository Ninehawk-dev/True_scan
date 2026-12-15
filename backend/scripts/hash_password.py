"""Print a password hash for GODMODE_PASSWORD_HASH (or any account).

Usage:
    python scripts/hash_password.py

The password is typed at a hidden prompt, so it never lands in shell history.
Paste the printed hash into the server's environment settings.
"""
import getpass
import hashlib
import os
import secrets
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


def main() -> int:
    # Same format as auth.hash_password, without importing the app (and its database).
    password = getpass.getpass("Password: ")
    if password != getpass.getpass("Repeat password: "):
        print("Passwords don't match.", file=sys.stderr)
        return 1
    n, r, p = 2 ** 14, 8, 1
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(password.encode(), salt=salt, n=n, r=r, p=p, dklen=32)
    print(f"scrypt${n}${r}${p}${salt.hex()}${digest.hex()}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
