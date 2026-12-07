#!/usr/bin/env python3
"""Unit tests for audit-takeout-photos.py; run with python3 directly."""

import importlib.util
import json
import tempfile
import unittest
import zipfile
from pathlib import Path

SCRIPT = Path(__file__).with_name("audit-takeout-photos.py")
spec = importlib.util.spec_from_file_location("audit_takeout_photos", SCRIPT)
audit = importlib.util.module_from_spec(spec)
spec.loader.exec_module(audit)


def jpeg(width: int, height: int, tail: bytes = b"") -> bytes:
    payload = b"\x08" + height.to_bytes(2, "big") + width.to_bytes(2, "big") + b"\x01\x01\x11\x00"
    return b"\xff\xd8\xff\xc0" + (len(payload) + 2).to_bytes(2, "big") + payload + tail


def box(name: bytes, payload: bytes) -> bytes:
    return (len(payload) + 8).to_bytes(4, "big") + name + payload


class ImageDimensionsTests(unittest.TestCase):
    def test_jpeg_and_png_dimensions(self):
        self.assertEqual(audit.image_dimensions(jpeg(640, 480)), {"width": 640, "height": 480})
        png = b"\x89PNG\r\n\x1a\n" + b"\x00\x00\x00\x0dIHDR" + (320).to_bytes(4, "big") + (200).to_bytes(4, "big")
        self.assertEqual(audit.image_dimensions(png), {"width": 320, "height": 200})

    def test_heif_selects_primary_item_not_thumbnail(self):
        thumbnail = box(b"ispe", b"\x00\x00\x00\x00" + (512).to_bytes(4, "big") + (512).to_bytes(4, "big"))
        primary = box(b"ispe", b"\x00\x00\x00\x00" + (4032).to_bytes(4, "big") + (3024).to_bytes(4, "big"))
        ipco = box(b"ipco", thumbnail + primary)
        ipma = box(b"ipma", b"\x00\x00\x00\x00" + (1).to_bytes(4, "big") + (7).to_bytes(2, "big") + b"\x01\x82")
        iprp = box(b"iprp", ipco + ipma)
        pitm = box(b"pitm", b"\x00\x00\x00\x00" + (7).to_bytes(2, "big"))
        meta = box(b"meta", b"\x00\x00\x00\x00" + pitm + iprp)
        ftyp = box(b"ftyp", b"heic\x00\x00\x00\x00mif1")
        self.assertEqual(audit.image_dimensions(ftyp + meta), {"width": 4032, "height": 3024})

    def test_short_lossless_webp_header(self):
        # A header-only dimension read needs 25 bytes, not the 30 used by VP8X.
        data = b"RIFF" + (18).to_bytes(4, "little") + b"WEBPVP8L" + (5).to_bytes(4, "little") + b"\x2f\x0f\x00\x03\x00"
        self.assertEqual(audit.image_dimensions(data), {"width": 16, "height": 13})

    def test_unknown_or_malformed_image_returns_none(self):
        self.assertIsNone(audit.image_dimensions(b"not an image"))
        self.assertIsNone(audit.image_dimensions(b"\xff\xd8\xff\xc0\x00\x01"))


class AuditTests(unittest.TestCase):
    def test_basename_candidates_hash_and_resolution_are_auditable(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            photo_dir = root / "content/posts/sample"
            photo_dir.mkdir(parents=True)
            local_bytes = jpeg(20, 15, b"local-processed")
            (photo_dir / "image-01.jpg").write_bytes(local_bytes)
            takeout_bytes = jpeg(40, 30, b"full-original")
            unused_bytes = jpeg(100, 100)
            zip_path = root / "part1.zip"
            with zipfile.ZipFile(zip_path, "w") as zf:
                base = audit.ALBUM_PREFIX
                zf.writestr(base + "metadata.json", json.dumps({"title": "Ghana 2022", "totalItems": "2", "totalItemsAccuracy": "EXACT"}))
                zf.writestr(base + "IMG_1234.jpg", takeout_bytes)
                zf.writestr(base + "IMG_1234.jpg.json", json.dumps({
                    "filename": "IMG_1234.jpg",
                    "sizeBytes": str(len(takeout_bytes)),
                    "hasOriginalBytes": "YES",
                    "creationTimestampMs": "should-not-be-emitted",
                }))
                zf.writestr(base + "unreferenced-private.jpg", unused_bytes)
                zf.writestr(base + "unreferenced-private.jpg.json", json.dumps({"filename": "unreferenced-private.jpg", "sizeBytes": str(len(unused_bytes))}))

            inventory_path = root / "inventory.json"
            inventory_path.write_text(json.dumps({"entries": [{
                "bundle": "posts/sample",
                "photos": [{
                    "file": "image-01.jpg",
                    "source": "https://example.test/image/IMG_1234.jpg?private-token=not-in-report",
                }],
            }]}), encoding="utf-8")
            report = audit.build_audit(zip_path, inventory_path, root)

            row = report["photos"][0]
            self.assertEqual(row["match"]["confidence"], "high-basename")
            self.assertEqual(row["match"]["method"], "same-source-basename")
            self.assertEqual(row["match"]["higherResolutionReviewCandidateCount"], 1)
            self.assertEqual(row["match"]["recommendation"], "manual-review-higher-resolution-candidate")
            candidate = row["match"]["candidates"][0]
            self.assertTrue(candidate["sidecarEvidence"]["declaredSizeMatches"])
            self.assertTrue(candidate["sidecarEvidence"]["originalBytesConfirmed"])
            self.assertFalse(candidate["byteIdenticalToImport"])
            serialized = json.dumps(report)
            self.assertNotIn("private-token", serialized)
            self.assertNotIn("unreferenced-private.jpg", serialized)
            self.assertNotIn("should-not-be-emitted", serialized)
            self.assertEqual(report["summary"]["albumImageFiles"], 2)
            self.assertEqual(report["summary"]["referencesWithoutCandidate"], 0)

    def test_unmatched_report_keeps_filename_but_not_opaque_url_id(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / "content/posts/sample").mkdir(parents=True)
            (root / "content/posts/sample/image.jpg").write_bytes(jpeg(10, 8))
            zip_path = root / "album.zip"
            with zipfile.ZipFile(zip_path, "w") as zf:
                zf.writestr(audit.ALBUM_PREFIX + "metadata.json", "{}")
            inventory_path = root / "inventory.json"
            inventory_path.write_text(json.dumps({"entries": [{
                "bundle": "posts/sample",
                "photos": [
                    {"file": "image.jpg", "source": "https://example.test/IMG_7777.HEIC?secret=query"},
                    {"file": "image.jpg", "source": "https://example.test/img/a/opaque-blogger-token"},
                ],
            }]}), encoding="utf-8")
            report = audit.build_audit(zip_path, inventory_path, root)
            self.assertEqual(report["photos"][0]["sourceBasename"], "IMG_7777.HEIC")
            self.assertIsNone(report["photos"][1]["sourceBasename"])
            serialized = json.dumps(report)
            self.assertNotIn("opaque-blogger-token", serialized)
            self.assertNotIn("secret=query", serialized)

    def test_exact_hash_is_strongest_provenance(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / "content/posts/sample").mkdir(parents=True)
            media = jpeg(17, 11)
            (root / "content/posts/sample/image.jpg").write_bytes(media)
            zip_path = root / "album.zip"
            with zipfile.ZipFile(zip_path, "w") as zf:
                base = audit.ALBUM_PREFIX
                zf.writestr(base + "metadata.json", "{}")
                zf.writestr(base + "different-name.jpg", media)
                zf.writestr(base + "different-name.jpg.json", json.dumps({
                    "filename": "different-name.jpg", "sizeBytes": str(len(media)), "hasOriginalBytes": "YES"
                }))
            inventory_path = root / "inventory.json"
            inventory_path.write_text(json.dumps({"entries": [{
                "bundle": "posts/sample",
                "photos": [{"file": "image.jpg", "source": "https://example.test/opaque-id"}],
            }]}), encoding="utf-8")
            report = audit.build_audit(zip_path, inventory_path, root)
            row = report["photos"][0]
            self.assertEqual(row["match"]["confidence"], "exact-bytes")
            self.assertEqual(row["match"]["method"], "sha256")
            self.assertEqual(row["match"]["byteIdenticalCandidateCount"], 1)

    def test_duplicate_suffix_normalization(self):
        self.assertEqual(audit._strip_copy_suffix("IMG_1680 2(3).jpeg"), "IMG_1680 2.jpeg")
        self.assertEqual(audit._strip_copy_suffix("IMG_1680 2.jpeg(3)"), "IMG_1680 2.jpeg(3)")


if __name__ == "__main__":
    unittest.main()
