import { useState, useRef } from "react";
import { uploadVideoFileToR2, formatBytes } from "../utils/r2MediaUpload";

/**
 * Reusable admin button that uploads a local video file (.mp4/.webm/.mov/.m3u8)
 * directly to Cloudflare R2 (multipart chunked for large files) with live
 * progress and cancellation, then invokes `onUploaded(publicUrl, file)`.
 */
export default function R2VideoUploadButton({
  mediaType = "movie",
  tmdbId = null,
  season = null,
  episode = null,
  label = "☁️ R2 Хуулах",
  disabled = false,
  compact = false,
  onUploaded,
  onToast,
}) {
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(null);
  const abortRef = useRef(null);
  const inputRef = useRef(null);

  const handleFileChange = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || uploading) return;

    const controller = new AbortController();
    abortRef.current = controller;
    setUploading(true);
    setProgress({ loaded: 0, total: file.size, percent: 0, name: file.name });

    try {
      const res = await uploadVideoFileToR2(file, {
        mediaType,
        tmdbId,
        season,
        episode,
        signal: controller.signal,
        onProgress: (p) => setProgress({ ...p, name: file.name }),
      });
      await onUploaded?.(res.publicUrl, file, res);
      onToast?.(`✓ «${file.name}» Cloudflare R2 руу амжилттай хуулагдлаа!`);
    } catch (err) {
      if (err?.name === "AbortError") {
        onToast?.("⏹ Видео хуулалт цуцлагдлаа.");
      } else {
        onToast?.(`⚠️ ${err?.message || "R2 хуулалтын алдаа гарлаа."}`);
      }
    } finally {
      setUploading(false);
      setProgress(null);
      abortRef.current = null;
    }
  };

  const handleCancel = () => {
    abortRef.current?.abort();
  };

  if (uploading && progress) {
    return (
      <div
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: 6,
          padding: compact ? "4px 8px" : "6px 10px",
          borderRadius: 8,
          background: "rgba(16, 185, 129, 0.14)",
          border: "1px solid rgba(16, 185, 129, 0.45)",
          fontSize: compact ? 11 : 12,
          color: "#6ee7b7",
          whiteSpace: "nowrap",
        }}
      >
        <span>
          ⏳ {progress.percent}% ({formatBytes(progress.loaded)} /{" "}
          {formatBytes(progress.total)})
        </span>
        <button
          type="button"
          onClick={handleCancel}
          style={{
            background: "rgba(239, 68, 68, 0.2)",
            border: "1px solid rgba(239, 68, 68, 0.5)",
            color: "#fca5a5",
            borderRadius: 5,
            padding: "1px 6px",
            fontSize: 11,
            cursor: "pointer",
            fontWeight: 700,
          }}
          title="Хуулалтыг цуцлах"
        >
          ✕
        </button>
      </div>
    );
  }

  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept="video/*,.mp4,.webm,.mov,.m3u8,.mkv"
        onChange={handleFileChange}
        style={{ display: "none" }}
      />
      <button
        type="button"
        className="btn btn-secondary"
        disabled={disabled || uploading}
        onClick={() => inputRef.current?.click()}
        style={{
          padding: compact ? "5px 9px" : "7px 12px",
          fontSize: compact ? 11.5 : 12,
          fontWeight: 700,
          borderColor: "rgba(56, 189, 248, 0.55)",
          color: "#7dd3fc",
          background: "rgba(56, 189, 248, 0.12)",
          whiteSpace: "nowrap",
        }}
        title="Компьютерээс видео файл (.mp4 / .webm / .mov) сонгож Cloudflare R2 руу шууд хуулах"
      >
        {label}
      </button>
    </>
  );
}
