"use client";

import { useMemo, useState } from "react";
import type { IRDocument } from "@vectorai/contracts";

export interface IRInspectorProps {
  irDocument: IRDocument | null;
}

export function IRInspector({ irDocument }: IRInspectorProps) {
  const [expanded, setExpanded] = useState(false);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");

  const formattedJson = useMemo(() => {
    if (!irDocument) return "";
    return JSON.stringify(irDocument, null, 2);
  }, [irDocument]);

  if (!irDocument) {
    return null;
  }

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(formattedJson);
      setCopyState("copied");
      setTimeout(() => setCopyState("idle"), 2000);
    } catch {
      setCopyState("failed");
    }
  };

  return (
    <section className="card" aria-label="IR v1.0 document inspector">
      <div className="card-header">
        <div>
          <h3 className="card-title">IR v1.0 Document Inspector</h3>
          <p className="muted-caption">
            Read-only internal representation ({irDocument.entities.length} entities,{" "}
            {irDocument.document.coordinate_system})
          </p>
        </div>
        <div className="action-row">
          <button
            type="button"
            className="button button-sm"
            onClick={() => void handleCopy()}
          >
            {copyState === "copied"
              ? "Copied"
              : copyState === "failed"
              ? "Copy failed"
              : "Copy JSON"}
          </button>
          <button
            type="button"
            className="button button-sm"
            aria-expanded={expanded}
            onClick={() => setExpanded((prev) => !prev)}
          >
            {expanded ? "Collapse JSON" : "Inspect JSON"}
          </button>
        </div>
      </div>

      {expanded && (
        <pre className="json-viewer" tabIndex={0}>
          <code>{formattedJson}</code>
        </pre>
      )}
    </section>
  );
}
