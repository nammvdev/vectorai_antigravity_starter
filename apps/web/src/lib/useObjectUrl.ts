"use client";

import { useEffect, useState } from "react";

export function useObjectUrl(blobOrFile: Blob | null): string | null {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!blobOrFile) {
      setUrl(null);
      return;
    }

    const objectUrl = URL.createObjectURL(blobOrFile);
    setUrl(objectUrl);

    return () => {
      URL.revokeObjectURL(objectUrl);
    };
  }, [blobOrFile]);

  return url;
}
