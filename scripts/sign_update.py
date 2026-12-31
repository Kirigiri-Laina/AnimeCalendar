"""维护者在 Windows 本机签署更新清单。verify 可在各平台独立执行。"""

import argparse
import base64
import hashlib
import json
import re
from pathlib import Path

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "src-tauri/src/update-key.txt"
PRODUCT = "Kirigiri-Laina/AnimeCalendar"
PACKAGES = (
    "AnimeCalendar-Android-arm64.apk",
    "AnimeCalendar-macOS-arm64.dmg",
    "AnimeCalendar-macOS-x64.dmg",
    "AnimeCalendar-Windows-x64.zip",
)
MAX_SIZE = 256 * 1024 * 1024


def b64(data):
    return base64.b64encode(data).decode("ascii")


def public_bytes(key):
    return key.public_key().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)


def init_key(path):
    import win32crypt

    if PUBLIC.exists() or path.exists():
        raise FileExistsError("Existing update keys will not be overwritten")
    key = Ed25519PrivateKey.generate()
    seed = key.private_bytes(serialization.Encoding.Raw, serialization.PrivateFormat.Raw,
                             serialization.NoEncryption())
    blob = win32crypt.CryptProtectData(seed, PRODUCT, None, None, None, 1)
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("xb") as output:
        output.write(blob)
    with PUBLIC.open("x", encoding="ascii", newline="\n") as output:
        output.write(b64(public_bytes(read_key(path))) + "\n")


def read_key(path):
    import win32crypt

    label, seed = win32crypt.CryptUnprotectData(path.read_bytes(), None, None, None, 1)
    if label != PRODUCT:
        raise ValueError("Wrong product key")
    return Ed25519PrivateKey.from_private_bytes(seed)


def metadata(path):
    size = path.stat().st_size
    if not 0 < size <= MAX_SIZE:
        raise ValueError(f"Invalid size for {path.name}")
    with path.open("rb") as stream:
        return {"size": size, "sha256": hashlib.file_digest(stream, "sha256").hexdigest()}


def payload(directory, version):
    if not re.fullmatch(r"(0|[1-9][0-9]{0,4})(\.(0|[1-9][0-9]{0,4})){2}", version):
        raise ValueError("Expected a stable version")
    assets = {name: metadata(directory / name) for name in PACKAGES}
    return json.dumps({"schema": 1, "product": PRODUCT, "version": version, "assets": assets},
                      separators=(",", ":"), sort_keys=True)


def seal(message, key):
    return json.dumps({"payload": message, "signature": b64(key.sign(message.encode()))},
                      indent=2) + "\n"


def verify(envelope, message, public):
    data = json.loads(envelope)
    Ed25519PublicKey.from_public_bytes(public).verify(
        base64.b64decode(data["signature"], validate=True), data["payload"].encode())
    if data["payload"] != message:
        raise ValueError("Release contents do not match the signed manifest")


def checksums(directory):
    return "".join(f'{metadata(directory / name)["sha256"]}  {name}\n'
                   for name in (*PACKAGES, "latest.json"))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("init", "sign", "verify"))
    parser.add_argument("--key", type=Path, help="Path to the DPAPI-protected signing key")
    parser.add_argument("--dir", type=Path, help="Release directory")
    args = parser.parse_args()
    if args.action in ("init", "sign"):
        if not args.key or args.key.resolve().is_relative_to(ROOT) or args.key.suffix != ".dpapi":
            parser.error("Provide --key outside the repository with a .dpapi extension")
    if args.action == "init":
        init_key(args.key)
        print("Created a user-protected key and pinned its public key.")
        return
    version = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["version"]
    directory = args.dir or ROOT / "release" / f"v{version}"
    public = base64.b64decode(PUBLIC.read_text(encoding="ascii").strip(), validate=True)
    message = payload(directory, version)
    signed = directory / "latest.json"
    sums = directory / "SHA256SUMS.txt"
    if args.action == "sign":
        envelope = seal(message, read_key(args.key))
        verify(envelope, message, public)
        signed.write_text(envelope, encoding="utf-8", newline="\n")
        sums.write_text(checksums(directory), encoding="ascii", newline="\n")
    verify(signed.read_text(encoding="utf-8"), payload(directory, version), public)
    if sums.read_text(encoding="ascii") != checksums(directory):
        raise ValueError("Unexpected checksum list")
    print(f"Verified v{version}, {len(PACKAGES)} packages, Ed25519 signature and SHA256SUMS.txt")


if __name__ == "__main__":
    main()
