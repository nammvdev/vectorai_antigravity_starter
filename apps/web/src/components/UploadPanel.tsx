"use client";

import { useRef, useState, type ChangeEvent, type DragEvent } from "react";
import { formatFileSize } from "@/lib/fileValidation";

export type WorkbenchStatus =
  | "empty"
  | "ready"
  | "processing"
  | "success"
  | "error";

export interface UploadPanelProps {
  selectedFile: File | null;
  validationError: string | null;
  status: WorkbenchStatus;
  onSelectFile: (file: File) => void;
  onClearFile: () => void;
  onProcess: () => void;
}

const STATUS_LABELS: Record<WorkbenchStatus, string> = {
  empty: "Empty",
  ready: "Ready",
  processing: "Processing",
  success: "Success",
  error: "Error",
};

function statusPillClass(status: WorkbenchStatus): string {
  if (status === "success") return "pill pill-ok";
  if (status === "processing" || status === "ready") return "pill pill-accent";
  if (status === "error") return "pill pill-err";
  return "pill pill-muted";
}

export function UploadPanel({
  selectedFile,
  validationError,
  status,
  onSelectFile,
  onClearFile,
  onProcess,
}: UploadPanelProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const isProcessing = status === "processing";
  const canProcess = Boolean(selectedFile) && !validationError && !isProcessing;

  const openFilePicker = () => {
    if (!isProcessing) {
      inputRef.current?.click();
    }
  };

  const handleInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) {
      onSelectFile(file);
    }
    event.target.value = "";
  };

  const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (!isProcessing && !isDragging) {
      setIsDragging(true);
    }
  };

  const handleDragLeave = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setIsDragging(false);
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setIsDragging(false);
    if (isProcessing) return;
    const droppedFile = event.dataTransfer.files?.[0];
    if (droppedFile) {
      onSelectFile(droppedFile);
    }
  };

  return (
    <section className="card" aria-label="Floor plan upload">
      <div className="card-header">
        <div>
          <h2 className="card-title">1. Upload Floor Plan Raster</h2>
          <p className="muted-caption">
            PNG, JPG, or JPEG up to 20 MB. Files are validated locally before upload.
          </p>
        </div>
        <span className={statusPillClass(status)} data-testid="workbench-status">
          {STATUS_LABELS[status]}
        </span>
      </div>

      <input
        ref={inputRef}
        type="file"
        accept=".png,.jpg,.jpeg,image/png,image/jpeg"
        aria-label="Select floor plan image"
        className="sr-only"
        onChange={handleInputChange}
        disabled={isProcessing}
      />

      <div
        role="button"
        tabIndex={isProcessing ? -1 : 0}
        aria-label="Drop floor plan image here or click to browse"
        className={`dropzone ${isDragging ? "dropzone-active" : ""} ${
          isProcessing ? "dropzone-disabled" : ""
        }`}
        onClick={openFilePicker}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            openFilePicker();
          }
        }}
        onDragEnter={handleDragOver}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        <div className="dropzone-title">
          {selectedFile
            ? "Drop a replacement image or click to choose another file"
            : "Click to select or drag and drop a floor plan image"}
        </div>
        <div className="dropzone-hint">
          Accepted formats: PNG, JPG, JPEG · Maximum size: 20 MB
        </div>
      </div>

      {selectedFile && (
        <div className="selected-file-bar">
          <div className="selected-file-meta">
            <span className="selected-file-name">{selectedFile.name}</span>
            <span className="chip">{formatFileSize(selectedFile.size)}</span>
          </div>
          <div className="action-row">
            <button
              type="button"
              className="button"
              onClick={openFilePicker}
              disabled={isProcessing}
            >
              Replace
            </button>
            <button
              type="button"
              className="button"
              onClick={onClearFile}
              disabled={isProcessing}
            >
              Remove
            </button>
          </div>
        </div>
      )}

      {validationError && (
        <div className="error-box" role="alert">
          {validationError}
        </div>
      )}

      <div className="upload-footer">
        <button
          type="button"
          className="button button-primary"
          onClick={onProcess}
          disabled={!canProcess}
        >
          {isProcessing ? "Processing..." : "Process Floor Plan"}
        </button>

        {isProcessing && (
          <div className="processing-indicator" role="status" aria-live="polite">
            <span className="spinner" aria-hidden="true" />
            <span>
              Running raster preprocessing, primitive detection, and IR/SVG validation...
            </span>
          </div>
        )}
      </div>
    </section>
  );
}
