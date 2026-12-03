import { describe, it, expect, vi, afterEach } from "vitest";
import React from "react";
import { createRoot } from "react-dom/client";
import { act } from "react-dom/test-utils";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import {
  crc32Bytes,
  sanitizeFileNameSegment,
  buildEpisodeSrtFilename,
  buildSrtFolderName,
  buildZipUint8Array,
} from "../src/utils/srtDownloader";
import AdminSrtDownloadPanel from "../src/components/AdminSrtDownloadPanel";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function parseStoredZipEntries(u8) {
  const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const decoder = new TextDecoder();
  const entries = [];
  let offset = 0;

  while (offset + 30 <= u8.length && view.getUint32(offset, true) === 0x04034b50) {
    const flags = view.getUint16(offset + 6, true);
    const method = view.getUint16(offset + 8, true);
    const crc = view.getUint32(offset + 14, true);
    const compSize = view.getUint32(offset + 18, true);
    const uncompSize = view.getUint32(offset + 22, true);
    const nameLen = view.getUint16(offset + 26, true);
    const extraLen = view.getUint16(offset + 28, true);
    const name = decoder.decode(u8.slice(offset + 30, offset + 30 + nameLen));
    const dataStart = offset + 30 + nameLen + extraLen;
    const data = u8.slice(dataStart, dataStart + compSize);
    entries.push({ flags, method, crc, compSize, uncompSize, name, text: decoder.decode(data) });
    offset = dataStart + compSize;
  }

  // Verify End of Central Directory signature at the tail
  const eocdOffset = u8.length - 22;
  const eocdSig = view.getUint32(eocdOffset, true);
  const totalEntries = view.getUint16(eocdOffset + 10, true);
  return { entries, eocdSig, totalEntries };
}

describe("srtDownloader utilities", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("sanitizes filenames while preserving Mongolian Cyrillic and builds tidy episode/folder names", () => {
    expect(sanitizeFileNameSegment('Attack: On/Titan*? "Final"')).toBe(
      "Attack On Titan Final",
    );
    expect(sanitizeFileNameSegment("  Хөрш айлын нууц...  ")).toBe(
      "Хөрш айлын нууц",
    );

    expect(
      buildEpisodeSrtFilename({
        title: "Хөрш айлын нууц",
        mediaType: "tv",
        season: 1,
        episode: 3,
        langTag: "mn",
      }),
    ).toBe("Хөрш айлын нууц - S01E03.mn.srt");

    expect(
      buildEpisodeSrtFilename({
        title: "Inception",
        mediaType: "movie",
        langTag: "en",
      }),
    ).toBe("Inception.en.srt");

    expect(
      buildSrtFolderName({
        title: "Хөрш айлын нууц",
        mediaType: "tv",
        season: 2,
        scope: "season",
        langTag: "mn",
      }),
    ).toBe("Хөрш айлын нууц - S02 (MN SRT)");

    expect(
      buildSrtFolderName({
        title: "Squid Game",
        mediaType: "tv",
        season: null,
        scope: "all",
        langTag: "en",
      }),
    ).toBe("Squid Game - All (EN SRT)");
  });

  it("computes standard IEEE CRC-32 and packs multiple SRT files inside 1 UTF-8 ZIP folder", () => {
    const checkBytes = new TextEncoder().encode("123456789");
    expect(crc32Bytes(checkBytes)).toBe(0xcbf43926);

    const ep1 = "1\n00:00:01,000 --> 00:00:03,000\nСайн байна уу!\n";
    const ep2 = "1\n00:00:02,000 --> 00:00:04,000\nХоёрдугаар анги.\n";

    const zipBytes = buildZipUint8Array(
      [
        { name: "Хөрш - S01E01.mn.srt", content: ep1 },
        { name: "Хөрш - S01E02.mn.srt", content: ep2 },
        { name: "Хөрш - S01E02.mn.srt", content: ep2 }, // duplicate name test
      ],
      { rootFolder: "Хөрш - S01 (MN SRT)" },
    );

    const parsed = parseStoredZipEntries(zipBytes);
    expect(parsed.eocdSig).toBe(0x06054b50);
    expect(parsed.totalEntries).toBe(3);
    expect(parsed.entries).toHaveLength(3);

    expect(parsed.entries[0].flags).toBe(0x0800);
    expect(parsed.entries[0].method).toBe(0);
    expect(parsed.entries[0].name).toBe("Хөрш - S01 (MN SRT)/Хөрш - S01E01.mn.srt");
    expect(parsed.entries[0].text).toBe(ep1);

    expect(parsed.entries[1].name).toBe("Хөрш - S01 (MN SRT)/Хөрш - S01E02.mn.srt");
    expect(parsed.entries[2].name).toBe("Хөрш - S01 (MN SRT)/Хөрш - S01E02.mn_2.srt");

    // Cross-verify real-world PKZIP compatibility using Python's stdlib zipfile if available
    const tmpZip = path.join(os.tmpdir(), `uzverse_srt_test_${Date.now()}.zip`);
    try {
      fs.writeFileSync(tmpZip, zipBytes);
      try {
        const out = execFileSync(
          "python",
          [
            "-c",
            "import sys, zipfile; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; print(len(z.namelist()))",
            tmpZip,
          ],
          { encoding: "utf8" },
        );
        expect(out.trim()).toBe("3");
      } catch (err) {
        if (err?.code !== "ENOENT") throw err;
      }
    } finally {
      try {
        fs.unlinkSync(tmpZip);
      } catch {}
    }
  });

  it("renders both Single Episode and All-in-One-Folder download options for TV series", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    const tvMeta = {
      title: "Test Anime",
      seasons: [
        {
          seasonNumber: 1,
          episodeCount: 2,
          episodes: [
            { season: 1, episode: 1, subKey: "tv_100_s1e1" },
            { season: 1, episode: 2, subKey: "tv_100_s1e2" },
          ],
        },
        {
          seasonNumber: 2,
          episodeCount: 2,
          episodes: [
            { season: 2, episode: 1, subKey: "tv_100_s2e1" },
            { season: 2, episode: 2, subKey: "tv_100_s2e2" },
          ],
        },
      ],
    };

    try {
      await act(async () => {
        root.render(
          React.createElement(AdminSrtDownloadPanel, {
            item: { id: 100, name: "Test Anime", media_type: "tv" },
            mediaType: "tv",
            title: "Test Anime",
            tvMeta,
            selectedSeason: 1,
            selectedEpisode: 2,
          }),
        );
      });

      const text = container.textContent || "";
      expect(text).toContain("Нэг ангиар татах");
      expect(text).toContain("S1E2 .SRT татах");
      expect(text).toContain("Бүх ангийг 1 фолдерт татах");
      expect(text).toContain("Бүх бүлэг (4)");
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    }
  });
});
