#!/usr/bin/env python3
"""Audit the Ghana 2022 Takeout album against the imported photo inventory.

Reads only the Ghana 2022 album prefix from the Takeout ZIP. It never extracts
archive files and never copies album metadata or media into the repository.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import struct
import sys
import zipfile
from collections import defaultdict
from pathlib import Path
from urllib.parse import unquote, urlsplit

ALBUM_PREFIX = "Takeout/Blogger/Albums/Ghana 2022/"
IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp", ".heic", ".heif", ".gif"}
JPEG_SOF_MARKERS = {
    0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7,
    0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF,
}


def _dimensions(width: int, height: int) -> dict[str, int] | None:
    if width <= 0 or height <= 0:
        return None
    return {"width": width, "height": height}


def _jpeg_dimensions(data: bytes) -> dict[str, int] | None:
    if len(data) < 4 or data[:2] != b"\xff\xd8":
        return None
    pos = 2
    while pos < len(data):
        if data[pos] != 0xFF:
            pos += 1
            continue
        while pos < len(data) and data[pos] == 0xFF:
            pos += 1
        if pos >= len(data):
            break
        marker = data[pos]
        pos += 1
        if marker in (0xD8, 0xD9) or 0xD0 <= marker <= 0xD7 or marker == 0x01:
            continue
        if pos + 2 > len(data):
            break
        segment_length = int.from_bytes(data[pos:pos + 2], "big")
        if segment_length < 2 or pos + segment_length > len(data):
            break
        if marker in JPEG_SOF_MARKERS and segment_length >= 7:
            payload = pos + 2
            height = int.from_bytes(data[payload + 1:payload + 3], "big")
            width = int.from_bytes(data[payload + 3:payload + 5], "big")
            return _dimensions(width, height)
        pos += segment_length
        if marker == 0xDA:  # Start of scan: there are no more image headers.
            break
    return None


def _box_headers(data: bytes, start: int, end: int):
    """Yield ISO-BMFF child boxes as (type, payload-start, payload-end)."""
    pos = start
    while pos + 8 <= end:
        size = int.from_bytes(data[pos:pos + 4], "big")
        box_type = data[pos + 4:pos + 8]
        header_size = 8
        if size == 1:
            if pos + 16 > end:
                return
            size = int.from_bytes(data[pos + 8:pos + 16], "big")
            header_size = 16
        elif size == 0:
            size = end - pos
        if size < header_size or pos + size > end:
            return
        payload_start = pos + header_size
        payload_end = pos + size
        yield box_type, payload_start, payload_end
        pos += size


def _heif_dimensions(data: bytes) -> dict[str, int] | None:
    # HEIF image properties live under meta/iprp/ipco/ispe. `meta` and
    # `ipma` are FullBoxes. Select the `ispe` associated with the primary
    # item (the first ispe can describe a 512px thumbnail).
    for box_type, meta_start, meta_end in _box_headers(data, 0, len(data)):
        if box_type != b"meta" or meta_start + 4 > meta_end:
            continue
        meta_children = list(_box_headers(data, meta_start + 4, meta_end))
        primary_id = None
        for child_type, child_start, child_end in meta_children:
            if child_type == b"pitm" and child_start + 6 <= child_end:
                version = data[child_start]
                id_size = 4 if version == 1 else 2
                if child_start + 4 + id_size <= child_end:
                    primary_id = int.from_bytes(data[child_start + 4:child_start + 4 + id_size], "big")

        for child_type, iprp_start, iprp_end in meta_children:
            if child_type != b"iprp":
                continue
            iprp_children = list(_box_headers(data, iprp_start, iprp_end))
            properties = []
            primary_property_indexes: set[int] = set()
            for prop_type, prop_start, prop_end in iprp_children:
                if prop_type == b"ipco":
                    properties = list(_box_headers(data, prop_start, prop_end))
                elif prop_type == b"ipma" and primary_id is not None and prop_start + 8 <= prop_end:
                    version = data[prop_start]
                    flags = int.from_bytes(data[prop_start + 1:prop_start + 4], "big")
                    entry_count = int.from_bytes(data[prop_start + 4:prop_start + 8], "big")
                    pos = prop_start + 8
                    entity_id_size = 4 if version >= 1 else 2
                    association_size = 2 if flags & 1 else 1
                    for _ in range(entry_count):
                        if pos + entity_id_size + 1 > prop_end:
                            break
                        entity_id = int.from_bytes(data[pos:pos + entity_id_size], "big")
                        pos += entity_id_size
                        association_count = data[pos]
                        pos += 1
                        for _ in range(association_count):
                            if pos + association_size > prop_end:
                                break
                            association = int.from_bytes(data[pos:pos + association_size], "big")
                            pos += association_size
                            property_index = association & (0x7FFF if association_size == 2 else 0x7F)
                            if entity_id == primary_id and property_index:
                                primary_property_indexes.add(property_index)

            ispe_dimensions = []
            for property_index, (property_type, property_start, property_end) in enumerate(properties, start=1):
                if property_type == b"ispe" and property_start + 12 <= property_end:
                    width = int.from_bytes(data[property_start + 4:property_start + 8], "big")
                    height = int.from_bytes(data[property_start + 8:property_start + 12], "big")
                    dimensions = _dimensions(width, height)
                    if dimensions:
                        ispe_dimensions.append((property_index, dimensions))
            for property_index, dimensions in ispe_dimensions:
                if property_index in primary_property_indexes:
                    return dimensions
            if ispe_dimensions:
                # Conservative fallback for HEIFs without a usable ipma map.
                return max(ispe_dimensions, key=lambda item: item[1]["width"] * item[1]["height"])[1]
    return None


def image_dimensions(data: bytes) -> dict[str, int] | None:
    """Read encoded pixel dimensions from common image headers (no decoder)."""
    if data.startswith(b"\xff\xd8"):
        return _jpeg_dimensions(data)
    if data.startswith(b"\x89PNG\r\n\x1a\n") and len(data) >= 24 and data[12:16] == b"IHDR":
        return _dimensions(*struct.unpack(">II", data[16:24]))
    if data.startswith((b"GIF87a", b"GIF89a")) and len(data) >= 10:
        return _dimensions(*struct.unpack("<HH", data[6:10]))
    if data.startswith(b"RIFF") and data[8:12] == b"WEBP" and len(data) >= 25:
        chunk_type = data[12:16]
        if chunk_type == b"VP8X" and len(data) >= 30:
            width = 1 + int.from_bytes(data[24:27], "little")
            height = 1 + int.from_bytes(data[27:30], "little")
            return _dimensions(width, height)
        if chunk_type == b"VP8 " and len(data) >= 30 and data[23:26] == b"\x9d\x01\x2a":
            width = int.from_bytes(data[26:28], "little") & 0x3FFF
            height = int.from_bytes(data[28:30], "little") & 0x3FFF
            return _dimensions(width, height)
        if chunk_type == b"VP8L" and len(data) >= 25 and data[20] == 0x2F:
            b0, b1, b2, b3 = data[21:25]
            width = 1 + b0 + ((b1 & 0x3F) << 8)
            height = 1 + ((b1 & 0xC0) >> 6) + (b2 << 2) + ((b3 & 0x0F) << 10)
            return _dimensions(width, height)
    if len(data) >= 12 and data[4:8] == b"ftyp":
        return _heif_dimensions(data)
    return None


def _strip_copy_suffix(filename: str) -> str:
    """Normalize common Takeout duplicate suffixes without changing the ext."""
    return re.sub(r"\(\d+\)(?=\.[^.]+$)", "", filename)


def _url_basename(source: str) -> str:
    path = urlsplit(source).path
    return unquote(path.rsplit("/", 1)[-1])


def _is_image_basename(filename: str) -> bool:
    return Path(filename).suffix.lower() in IMAGE_EXTENSIONS


def _sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _local_image(path: Path, relative_path: str) -> dict:
    data = path.read_bytes()
    return {
        "path": relative_path,
        "bytes": len(data),
        "sha256": _sha256(data),
        "dimensions": image_dimensions(data),
    }


def _album_metadata(zf: zipfile.ZipFile, prefix: str) -> tuple[dict, list[dict], int, list[dict]]:
    assets: list[dict] = []
    sidecars: list[dict] = []
    sidecar_file_count = 0
    album_metadata: dict = {}
    entries = [
        info for info in zf.infolist()
        if info.filename.startswith(prefix)
        and info.filename.rsplit("/", 1)[0] == prefix.rstrip("/")
        and not info.is_dir()
    ]
    for info in entries:
        archive_name = info.filename.rsplit("/", 1)[-1]
        if archive_name == "metadata.json":
            album_metadata = json.loads(zf.read(info))
        elif archive_name.lower().endswith(".json"):
            sidecar_file_count += 1
            raw = json.loads(zf.read(info))
            if isinstance(raw, dict) and isinstance(raw.get("filename"), str):
                sidecars.append({
                    "filename": raw["filename"],
                    "declaredBytes": _int_or_none(raw.get("sizeBytes")),
                    "hasOriginalBytes": raw.get("hasOriginalBytes") == "YES",
                })
        elif Path(archive_name).suffix.lower() in IMAGE_EXTENSIONS:
            data = zf.read(info)
            assets.append({
                "archiveFilename": archive_name,
                "normalizedFilename": _strip_copy_suffix(archive_name),
                "bytes": len(data),
                "sha256": _sha256(data),
                "dimensions": image_dimensions(data),
            })
    return album_metadata, assets, sidecar_file_count, sidecars


def _int_or_none(value) -> int | None:
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _dimension_gain(local: dict | None, candidate: dict | None) -> dict | None:
    if not local or not candidate:
        return None
    lw, lh = local["width"], local["height"]
    cw, ch = candidate["width"], candidate["height"]
    local_area, candidate_area = lw * lh, cw * ch
    local_edge, candidate_edge = max(lw, lh), max(cw, ch)
    local_aspect = min(lw, lh) / max(lw, lh)
    candidate_aspect = min(cw, ch) / max(cw, ch)
    aspect_delta = abs(local_aspect - candidate_aspect)
    area_ratio = candidate_area / local_area if local_area else 0
    qualifies = candidate_edge > local_edge and area_ratio >= 1.25 and aspect_delta <= 0.035
    return {
        "pixelAreaRatio": round(area_ratio, 3),
        "aspectRatioDelta": round(aspect_delta, 4),
        "qualifiesAsHigherResolutionReview": qualifies,
    }


def build_audit(takeout_zip: Path, inventory_path: Path, repo_root: Path) -> dict:
    inventory = json.loads(inventory_path.read_text(encoding="utf-8"))
    with zipfile.ZipFile(takeout_zip) as zf:
        album_meta, album_assets, sidecar_count, sidecars = _album_metadata(zf, ALBUM_PREFIX)

    exact_names: dict[str, list[dict]] = defaultdict(list)
    folded_names: dict[str, list[dict]] = defaultdict(list)
    by_hash: dict[str, list[dict]] = defaultdict(list)
    for asset in album_assets:
        asset["normalizedFilename"] = _strip_copy_suffix(asset["archiveFilename"])
        # Avoid emitting copied raw sidecar JSON; only use it for validation.
        sidecar_matches = [
            sidecar for sidecar in sidecars
            if sidecar["filename"] == asset["normalizedFilename"]
        ]
        matching_sizes = [s for s in sidecar_matches if s["declaredBytes"] == asset["bytes"]]
        asset["sidecarEvidence"] = {
            "matchingSidecarCount": len(sidecar_matches),
            "declaredSizeMatches": bool(matching_sizes),
            "originalBytesConfirmed": any(s["hasOriginalBytes"] for s in matching_sizes),
        }
        exact_names[asset["normalizedFilename"]].append(asset)
        folded_names[asset["normalizedFilename"].casefold()].append(asset)
        by_hash[asset["sha256"]].append(asset)

    rows: list[dict] = []
    for entry in inventory.get("entries", []):
        bundle = entry.get("bundle", "")
        for photo in entry.get("photos", []):
            source_name = _url_basename(photo.get("source", ""))
            local_rel = str(Path("content") / bundle / photo["file"])
            local = _local_image(repo_root / local_rel, local_rel)

            name_assets = exact_names.get(source_name, [])
            name_match = "exact" if name_assets else "none"
            if not name_assets and source_name:
                name_assets = folded_names.get(source_name.casefold(), [])
                if name_assets:
                    name_match = "case-insensitive"
            hash_assets = by_hash.get(local["sha256"], [])

            # Exact bytes trump a filename-only guess. Include every exact-hash
            # match, but do not expose any other unreferenced album filenames.
            candidates = list({a["archiveFilename"]: a for a in name_assets + hash_assets}.values())
            candidate_rows = []
            for asset in sorted(candidates, key=lambda a: a["archiveFilename"].casefold()):
                gain = _dimension_gain(local["dimensions"], asset["dimensions"])
                candidate_rows.append({
                    "archiveFilename": asset["archiveFilename"],
                    "originalFilename": asset["normalizedFilename"],
                    "bytes": asset["bytes"],
                    "sha256": asset["sha256"],
                    "dimensions": asset["dimensions"],
                    "byteIdenticalToImport": asset["sha256"] == local["sha256"],
                    "sidecarEvidence": asset["sidecarEvidence"],
                    "resolutionComparison": gain,
                })

            exact_byte_candidates = [a for a in candidate_rows if a["byteIdenticalToImport"]]
            higher_candidates = [
                a for a in candidate_rows
                if a["resolutionComparison"]
                and a["resolutionComparison"]["qualifiesAsHigherResolutionReview"]
            ]
            if exact_byte_candidates:
                confidence, method = "exact-bytes", "sha256"
            elif name_match == "exact":
                confidence, method = "high-basename", "same-source-basename"
            elif name_match == "case-insensitive":
                confidence, method = "medium-case-insensitive-basename", "case-insensitive-source-basename"
            else:
                confidence, method = "none", "no-basename-or-byte-match"

            if higher_candidates:
                recommendation = "manual-review-higher-resolution-candidate"
            elif exact_byte_candidates:
                recommendation = "retain-byte-identical-import"
            elif candidate_rows:
                recommendation = "no-clear-resolution-gain"
            else:
                recommendation = "no-candidate-found-in-this-album"

            row = {
                "bundle": bundle,
                "importedImage": local_rel,
                # Keep ordinary image filenames for unmatched audit rows, but
                # never publish opaque Blogger URL IDs as supposed filenames.
                "sourceBasename": source_name if _is_image_basename(source_name) else None,
                "localImage": local,
                "match": {
                    "confidence": confidence,
                    "method": method,
                    "candidateCount": len(candidate_rows),
                    "distinctCandidateHashes": len({a["sha256"] for a in candidate_rows}),
                    "byteIdenticalCandidateCount": len(exact_byte_candidates),
                    "higherResolutionReviewCandidateCount": len(higher_candidates),
                    "recommendation": recommendation,
                    "candidates": candidate_rows,
                },
            }
            rows.append(row)

    refs_by_bundle: dict[str, list[dict]] = defaultdict(list)
    for row in rows:
        refs_by_bundle[row["bundle"]].append(row)

    named_rows = [r for r in rows if r["match"]["method"] in {
        "same-source-basename", "case-insensitive-source-basename"
    }]
    exact_hash_rows = [r for r in rows if r["match"]["byteIdenticalCandidateCount"]]
    higher_rows = [r for r in rows if r["match"]["higherResolutionReviewCandidateCount"]]
    covered_rows = [r for r in rows if r["match"]["candidateCount"]]
    summary = {
        "inventoryPhotoReferences": len(rows),
        "localFilesAudited": len(rows),
        "localFilesWithDimensions": sum(bool(r["localImage"]["dimensions"]) for r in rows),
        "albumImageFiles": len(album_assets),
        "albumSidecarFiles": sidecar_count,
        "albumOriginalBytesConfirmedFiles": sum(
            a["sidecarEvidence"]["originalBytesConfirmed"] for a in album_assets
        ),
        "albumFilesWithSidecarSizeMatch": sum(
            a["sidecarEvidence"]["declaredSizeMatches"] for a in album_assets
        ),
        "albumFilesWithDimensions": sum(bool(a["dimensions"]) for a in album_assets),
        "referencesWithNamedMatch": len(named_rows),
        "exactCaseBasenameMatches": sum(r["match"]["method"] == "same-source-basename" for r in rows),
        "caseInsensitiveBasenameMatches": sum(r["match"]["method"] == "case-insensitive-source-basename" for r in rows),
        "referencesWithExactByteMatch": len(exact_hash_rows),
        "referencesWithAnyCandidate": len(covered_rows),
        "referencesWithoutCandidate": len(rows) - len(covered_rows),
        "referencesWithHigherResolutionReviewCandidate": len(higher_rows),
        "referencesWithDistinctCandidateVersions": sum(
            r["match"]["distinctCandidateHashes"] > 1 for r in rows
        ),
        "photoBundlesWithAnyCandidate": sum(
            any(r["match"]["candidateCount"] for r in bundle_rows)
            for bundle_rows in refs_by_bundle.values()
        ),
        "photoBundlesFullyCoveredByAlbum": sum(
            all(r["match"]["candidateCount"] for r in bundle_rows)
            for bundle_rows in refs_by_bundle.values()
        ),
        "photoBundlesAudited": len(refs_by_bundle),
    }
    declared_count = _int_or_none(album_meta.get("totalItems"))
    report = {
        "reportVersion": 1,
        "scope": {
            "takeoutAlbum": "Ghana 2022",
            "zipEntryPrefix": ALBUM_PREFIX.rstrip("/"),
            "inventory": str(inventory_path.relative_to(repo_root)) if inventory_path.is_relative_to(repo_root) else inventory_path.name,
            "method": "Source URL basenames and exact SHA-256 byte comparisons; image dimensions from file headers.",
        },
        "album": {
            "declaredImageCount": declared_count,
            "declaredCountAccuracy": album_meta.get("totalItemsAccuracy"),
            "actualImageFileCount": len(album_assets),
            "sidecarFileCount": sidecar_count,
        },
        "summary": summary,
        "photos": rows,
        "limitations": [
            "A matching source basename is strong provenance evidence, not proof that the bytes or visual content are identical.",
            "SHA-256 detects only byte-identical copies; this audit does not decode pixels or run perceptual/visual matching.",
            "No match means no filename or byte match in this one album, not that the image is absent from Takeout or elsewhere.",
            "Dimensions are encoded pixel dimensions from headers and do not account for EXIF rotation, crops, color rendering, focus, or composition.",
            "A larger pixel count is only a review lead. No photo is replaced automatically; visually compare the candidate and preserve caption/alt-text context before any change.",
            "Only the Ghana 2022 album folder is read. Other Takeout albums and metadata are not included in this report.",
        ],
    }
    return report


def render_markdown(report: dict) -> str:
    s = report["summary"]
    album = report["album"]
    lines = [
        "# Ghana 2022 Takeout photo audit",
        "",
        "Generated by `python3 scripts/audit-takeout-photos.py`. The script reads only the `Takeout/Blogger/Albums/Ghana 2022/` prefix from the private ZIP; it does not extract files. Per-photo evidence is in [takeout-photos-audit.json](takeout-photos-audit.json).",
        "",
        "## Coverage",
        "",
        f"- Album metadata declares **{album['declaredImageCount']}** images ({album['declaredCountAccuracy']}); **{album['actualImageFileCount']}** image files and **{album['sidecarFileCount']}** image sidecars were found.",
        f"- Audited **{s['inventoryPhotoReferences']}** imported photo references; **{s['localFilesWithDimensions']}** local files had readable dimensions.",
        f"- Album sidecar byte sizes match **{s['albumFilesWithSidecarSizeMatch']} / {s['albumImageFiles']}** archive image entries; **{s['albumOriginalBytesConfirmedFiles']}** sidecars confirm original bytes.",
        f"- Same-basename candidates: **{s['referencesWithNamedMatch']}** references ({s['exactCaseBasenameMatches']} case-exact, {s['caseInsensitiveBasenameMatches']} case-insensitive).",
        f"- Byte-identical SHA-256 matches: **{s['referencesWithExactByteMatch']}**; any filename or byte candidate: **{s['referencesWithAnyCandidate']}**; no candidate in this album: **{s['referencesWithoutCandidate']}**.",
        f"- Higher-resolution manual-review leads: **{s['referencesWithHigherResolutionReviewCandidate']}** references, across **{s['photoBundlesWithAnyCandidate']}** photo bundles. Fully covered bundles: **{s['photoBundlesFullyCoveredByAlbum']}** of {s['photoBundlesAudited']}.",
        "",
        "## Higher-resolution review leads",
        "",
        "These are not replacement instructions. The script flags a candidate only when header dimensions show at least 25% more pixel area, a larger long edge, and a similar orientation-neutral aspect ratio (within 0.035). Each still needs visual identity, crop/orientation, and contextual review.",
        "",
        "| Imported image | Takeout candidate(s) (pixel dimensions) | Imported px | Area gain | Confidence |",
        "| --- | --- | ---: | ---: | --- |",
    ]
    for row in report["photos"]:
        match = row["match"]
        if not match["higherResolutionReviewCandidateCount"]:
            continue
        local_dims = row["localImage"]["dimensions"]
        local_text = f"{local_dims['width']}×{local_dims['height']}" if local_dims else "unknown"
        candidates = [
            c for c in match["candidates"]
            if c["resolutionComparison"] and c["resolutionComparison"]["qualifiesAsHigherResolutionReview"]
        ]
        candidate_text = "; ".join(
            f"`{c['archiveFilename']}` ({c['dimensions']['width']}×{c['dimensions']['height']})"
            for c in candidates
        )
        top_ratio = max(c["resolutionComparison"]["pixelAreaRatio"] for c in candidates)
        lines.append(
            f"| `{row['importedImage']}` | {candidate_text} | {local_text} | {top_ratio:.2f}× | {match['confidence']} |"
        )
    if not any(r["match"]["higherResolutionReviewCandidateCount"] for r in report["photos"]):
        lines.append("| No candidates met the review threshold. | — | — | — | — |")
    lines.extend([
        "",
        "## Interpretation and next actions",
        "",
        "1. Treat same-basename rows as high-confidence identity leads, not automatic visual proof. A byte-identical SHA-256 is definitive for file identity; a non-identical file with the same basename can still be a transcoded, resized, or edited version.",
        "2. For each higher-resolution lead, compare the actual image visually with the imported photo. Resolve duplicate versions and check crop, orientation, color, and subject before deciding whether it improves the public post.",
        "3. If a replacement is approved later, retain the post's existing caption and alt text, record the old/new hashes and provenance, and resize/re-encode for the site. No public photos were changed by this audit.",
        "4. For unmatched references, use another authorized archive source or human visual review if coverage is needed. This report does not prove that unmatched images are absent.",
        "",
        "## Method and limitations",
        "",
        "- Source URLs and query strings are omitted. Ordinary image basenames are retained for unmatched coverage rows; opaque URL IDs without an image extension are suppressed.",
        "- The audit checks source basenames (including duplicate-name normalization), exact SHA-256 hashes, sidecar-declared byte sizes/original-byte flags, and pixel dimensions read from JPEG/PNG/WebP/GIF/HEIF headers.",
        "- It does not expose timestamps, location/EXIF fields, other albums, or raw sidecar JSON. It does not perform perceptual matching or judge image quality, sharpness, color, copyright, or post context.",
        "- Re-run with `python3 scripts/audit-takeout-photos.py --takeout /data/private/ghana2022-takeout/part1.zip` after updating the import or Takeout file. Tests: `python3 scripts/audit-takeout-photos.test.py`.",
        "",
    ])
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    repo_root = Path(__file__).resolve().parent.parent
    parser.add_argument("--takeout", type=Path, default=Path("/data/private/ghana2022-takeout/part1.zip"))
    parser.add_argument("--inventory", type=Path, default=repo_root / "docs/blogger-inventory.json")
    parser.add_argument("--repo-root", type=Path, default=repo_root)
    parser.add_argument("--json-output", type=Path, default=repo_root / "docs/takeout-photos-audit.json")
    parser.add_argument("--markdown-output", type=Path, default=repo_root / "docs/takeout-photos-audit.md")
    args = parser.parse_args(argv)

    try:
        report = build_audit(args.takeout, args.inventory, args.repo_root)
        args.json_output.parent.mkdir(parents=True, exist_ok=True)
        args.json_output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        args.markdown_output.parent.mkdir(parents=True, exist_ok=True)
        args.markdown_output.write_text(render_markdown(report), encoding="utf-8")
    except (OSError, ValueError, KeyError, zipfile.BadZipFile) as exc:
        print(f"Photo audit failed: {exc}", file=sys.stderr)
        return 1

    summary = report["summary"]
    print(
        f"Audited {summary['inventoryPhotoReferences']} references: "
        f"{summary['referencesWithAnyCandidate']} candidate matches, "
        f"{summary['referencesWithExactByteMatch']} byte-identical, "
        f"{summary['referencesWithHigherResolutionReviewCandidate']} higher-resolution review leads."
    )
    print(f"Wrote {args.json_output} and {args.markdown_output}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
