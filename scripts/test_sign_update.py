"""使用随机测试密钥验证发行清单，不读取维护者凭据。"""

import json
import tempfile
import unittest
from pathlib import Path

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

import sign_update as signing


class ReleaseSignatureTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.key = Ed25519PrivateKey.generate()
        for name in signing.PACKAGES:
            (self.root / name).write_bytes(name.encode())
        self.message = signing.payload(self.root, "2.6.0")
        self.envelope = signing.seal(self.message, self.key)
        self.public = signing.public_bytes(self.key)

    def test_signed_assets(self):
        signing.verify(self.envelope, self.message, self.public)
        data = json.loads(self.message)
        self.assertEqual(data["product"], "Kirigiri-Laina/AnimeCalendar")
        self.assertEqual(set(data["assets"]), set(signing.PACKAGES))
        self.assertEqual(len(data["assets"]), 4)
        (self.root / "latest.json").write_text(self.envelope)
        self.assertEqual(len(signing.checksums(self.root).splitlines()), 5)

    def test_wrong_version_key_or_content(self):
        with self.assertRaises(InvalidSignature):
            signing.verify(self.envelope.replace("2.6.0", "2.6.1"), self.message, self.public)
        with self.assertRaises(InvalidSignature):
            signing.verify(self.envelope, self.message, signing.public_bytes(Ed25519PrivateKey.generate()))
        (self.root / signing.PACKAGES[0]).write_bytes(b"changed")
        with self.assertRaises(ValueError):
            signing.verify(self.envelope, signing.payload(self.root, "2.6.0"), self.public)

    def test_invalid_release(self):
        with self.assertRaises(ValueError):
            signing.payload(self.root, "2.6.0-beta.1")
        (self.root / signing.PACKAGES[0]).write_bytes(b"")
        with self.assertRaises(ValueError):
            signing.payload(self.root, "2.6.0")
