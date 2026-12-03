import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type {
  ProcessingErrorResponse,
  ProcessSuccessResponse,
} from "@vectorai/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SVGPreview } from "@/components/SVGPreview";
import { Workbench } from "@/components/Workbench";
import {
  buildSvgDownloadFilename,
  MAX_UPLOAD_BYTES,
} from "@/lib/fileValidation";
import { processFloorPlan } from "@/lib/processApi";
import { parseSvgViewBox } from "@/lib/svgViewBox";

function makeSampleSuccessResponse(): ProcessSuccessResponse {
  return {
    success: true,
    data: {
      ir_document: {
        schema_version: "1.0",
        document: {
          id: "doc_web_test_01",
          units: "px",
          coordinate_system: "cartesian_y_up",
          bounds: { min_x: 0, min_y: 0, max_x: 640, max_y: 480 },
          raster_dimensions: { width_px: 640, height_px: 480 },
          calibration: {
            status: "uncalibrated",
            mode: "none",
            confirmed_by_user: false,
          },
        },
        entities: [
          {
            id: "entity_0001",
            type: "line",
            geometry: { start: [20, 400], end: [600, 400] },
            layer: "unclassified",
            source: { method: "raster_detection" },
            confidence: 0.96,
            review_status: "needs_review",
            attributes: { length_px: 580 },
          },
        ],
      },
      svg: '<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="640px" height="480px" viewBox="0 -480 640 480"><metadata/><g id="layer_unclassified"><line id="entity_0001" x1="20" y1="-400" x2="600" y2="-400" data-entity-id="entity_0001"/></g></svg>\n',
      summary: {
        width_px: 640,
        height_px: 480,
        entity_count: 1,
        validation_passed: true,
        schema_version: "1.0",
        document_id: "doc_web_test_01",
        detected_format: "png",
        units: "px",
        deskew_applied: false,
        deskew_angle_deg: 0,
        svg_viewbox: "0 -480 640 480",
      },
    },
  };
}

describe("VectorAI MVP 1 Workbench", () => {
  let urlCounter = 0;
  let createdUrls: Array<{ url: string; object: unknown }> = [];
  let revokedUrls: string[] = [];
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    urlCounter = 0;
    createdUrls = [];
    revokedUrls = [];

    URL.createObjectURL = vi.fn((obj: Blob | MediaSource) => {
      urlCounter += 1;
      const url = `blob:http://localhost:3000/mock-${urlCounter}`;
      createdUrls.push({ url, object: obj });
      return url;
    });
    URL.revokeObjectURL = vi.fn((url: string) => {
      revokedUrls.push(url);
    });
  });

  afterEach(() => {
    cleanup();
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("1. handles file selection via input and drag-and-drop and enables Process Floor Plan", () => {
    render(<Workbench />);

    const processBtn = screen.getByRole("button", { name: "Process Floor Plan" });
    expect((processBtn as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId("workbench-status").textContent).toBe("Empty");

    const fileInput = screen.getByLabelText("Select floor plan image");
    const pngFile = new File([new Uint8Array([137, 80, 78, 71])], "floor-plan.png", {
      type: "image/png",
    });

    fireEvent.change(fileInput, { target: { files: [pngFile] } });

    expect(screen.getByTestId("workbench-status").textContent).toBe("Ready");
    expect(screen.getAllByText("floor-plan.png").length).toBeGreaterThanOrEqual(1);
    expect((processBtn as HTMLButtonElement).disabled).toBe(false);

    // Drag and drop replacement
    const dropzone = screen.getByRole("button", {
      name: "Drop floor plan image here or click to browse",
    });
    const jpgFile = new File([new Uint8Array([255, 216, 255])], "scan.jpg", {
      type: "image/jpeg",
    });
    fireEvent.drop(dropzone, { dataTransfer: { files: [jpgFile] } });

    expect(screen.getAllByText("scan.jpg").length).toBeGreaterThanOrEqual(1);
    expect((processBtn as HTMLButtonElement).disabled).toBe(false);
  });

  it("2. rejects invalid file types and keeps Process Floor Plan disabled", () => {
    render(<Workbench />);
    const fileInput = screen.getByLabelText("Select floor plan image");
    const txtFile = new File(["hello"], "notes.txt", { type: "text/plain" });

    fireEvent.change(fileInput, { target: { files: [txtFile] } });

    expect(screen.getByTestId("workbench-status").textContent).toBe("Error");
    expect(screen.getByRole("alert").textContent).toContain("Unsupported file type");
    expect(
      (screen.getByRole("button", { name: "Process Floor Plan" }) as HTMLButtonElement)
        .disabled
    ).toBe(true);
  });

  it("3. validates empty files and files exceeding 20 MB", () => {
    render(<Workbench />);
    const fileInput = screen.getByLabelText("Select floor plan image");

    const emptyFile = new File([], "empty.png", { type: "image/png" });
    fireEvent.change(fileInput, { target: { files: [emptyFile] } });
    expect(screen.getByRole("alert").textContent).toContain("empty");
    expect(
      (screen.getByRole("button", { name: "Process Floor Plan" }) as HTMLButtonElement)
        .disabled
    ).toBe(true);

    const oversizedFile = new File([new Uint8Array([137, 80, 78, 71])], "huge.png", {
      type: "image/png",
    });
    Object.defineProperty(oversizedFile, "size", { value: MAX_UPLOAD_BYTES + 1 });
    fireEvent.change(fileInput, { target: { files: [oversizedFile] } });

    expect(screen.getByRole("alert").textContent).toContain("exceeds the 20 MB limit");
    expect(
      (screen.getByRole("button", { name: "Process Floor Plan" }) as HTMLButtonElement)
        .disabled
    ).toBe(true);
  });

  it("4. sends multipart FormData with 'file' field and no manual Content-Type header", async () => {
    const sample = makeSampleSuccessResponse();
    const fetchMock = vi.fn(async () => {
      return new Response(JSON.stringify(sample), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const file = new File([new Uint8Array([137, 80, 78, 71])], "plan.png", {
      type: "image/png",
    });
    const result = await processFloorPlan(file, { baseUrl: "http://127.0.0.1:4000" });

    expect(result).toEqual(sample);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const call = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const [url, init] = call;
    expect(url).toBe("http://127.0.0.1:4000/api/v1/process");
    expect(init.method).toBe("POST");
    expect(init.headers).toBeUndefined();
    expect(init.body).toBeInstanceOf(FormData);
    const sentFile = (init.body as FormData).get("file");
    expect(sentFile).toBeInstanceOf(File);
    expect((sentFile as File).name).toBe("plan.png");
  });

  it("5 & 6 & 9. shows loading state, renders successful SVG Blob preview, and displays summary", async () => {
    const sample = makeSampleSuccessResponse();
    let resolveFetch!: (value: Response) => void;
    const pendingPromise = new Promise<Response>((resolve) => {
      resolveFetch = resolve;
    });

    globalThis.fetch = vi.fn(() => pendingPromise) as unknown as typeof fetch;

    const { container } = render(<Workbench />);
    const fileInput = screen.getByLabelText("Select floor plan image");
    const pngFile = new File([new Uint8Array([137, 80, 78, 71])], "level1.png", {
      type: "image/png",
    });

    fireEvent.change(fileInput, { target: { files: [pngFile] } });
    fireEvent.click(screen.getByRole("button", { name: "Process Floor Plan" }));

    // 5. Processing loading state
    expect(screen.getByTestId("workbench-status").textContent).toBe("Processing");
    const busyButton = screen.getByRole("button", { name: "Processing..." });
    expect((busyButton as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/Running raster preprocessing/)).toBeTruthy();

    resolveFetch(
      new Response(JSON.stringify(sample), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    );

    // 6 & 9. Success rendering and isolated SVG Blob URL <img> preview (never inline <svg>)
    await waitFor(() => {
      expect(screen.getByTestId("workbench-status").textContent).toBe("Success");
    });

    const summarySection = screen.getByRole("region", { name: "Processing summary" });
    expect(within(summarySection).getByText("640 × 480 px")).toBeTruthy();
    expect(within(summarySection).getByText("PNG")).toBeTruthy();
    expect(within(summarySection).getByText("Validation Passed")).toBeTruthy();
    expect(within(summarySection).getByText("0 -480 640 480")).toBeTruthy();
    expect(within(summarySection).getByText("doc_web_test_01")).toBeTruthy();

    const svgImg = (await waitFor(() =>
      screen.getByAltText("Generated SVG vector floor plan preview")
    )) as HTMLImageElement;
    expect(svgImg.src).toContain("blob:http://localhost:3000/mock-");
    expect(container.querySelector("svg")).toBeNull();

    const svgBlobEntry = createdUrls.find(
      (item) => item.object instanceof Blob && item.object.type.includes("image/svg+xml")
    );
    expect(svgBlobEntry).toBeDefined();
  });

  it("7. renders backend validation error code, message, and details", async () => {
    const errorPayload: ProcessingErrorResponse = {
      success: false,
      error: {
        code: "ir_validation_failed",
        message: "Generated IR v1.0 document failed validation.",
        details: ["/entities/0/geometry/outer_ring: self-intersection detected"],
      },
    };

    globalThis.fetch = vi.fn(async () => {
      return new Response(JSON.stringify(errorPayload), {
        status: 422,
        headers: { "content-type": "application/json" },
      });
    }) as unknown as typeof fetch;

    render(<Workbench />);
    const fileInput = screen.getByLabelText("Select floor plan image");
    fireEvent.change(fileInput, {
      target: {
        files: [new File([new Uint8Array([137, 80, 78, 71])], "bad.png", { type: "image/png" })],
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "Process Floor Plan" }));

    await waitFor(() => {
      expect(screen.getByTestId("workbench-status").textContent).toBe("Error");
    });

    expect(screen.getByText("ir_validation_failed")).toBeTruthy();
    expect(
      screen.getByText("Generated IR v1.0 document failed validation.")
    ).toBeTruthy();
    expect(
      screen.getByText("/entities/0/geometry/outer_ring: self-intersection detected")
    ).toBeTruthy();
  });

  it("8. handles network errors cleanly without exposing stack traces", async () => {
    globalThis.fetch = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    }) as unknown as typeof fetch;

    render(<Workbench />);
    const fileInput = screen.getByLabelText("Select floor plan image");
    fireEvent.change(fileInput, {
      target: {
        files: [new File([new Uint8Array([137, 80, 78, 71])], "plan.png", { type: "image/png" })],
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "Process Floor Plan" }));

    await waitFor(() => {
      expect(screen.getByTestId("workbench-status").textContent).toBe("Error");
    });

    expect(screen.getByText("network_error")).toBeTruthy();
    expect(screen.getByText(/Unable to reach the API server/)).toBeTruthy();
  });

  it("10 & 11. downloads sanitized .svg Blob and revokes object URLs on replace/unmount", async () => {
    const sample = makeSampleSuccessResponse();
    globalThis.fetch = vi.fn(async () => {
      return new Response(JSON.stringify(sample), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as unknown as typeof fetch;

    const clickSpy = vi.fn();
    const originalCreateElement = document.createElement.bind(document);
    let lastDownloadAnchor: HTMLAnchorElement | null = null;
    vi.spyOn(document, "createElement").mockImplementation(((tagName: string) => {
      const el = originalCreateElement(tagName);
      if (tagName === "a") {
        lastDownloadAnchor = el as HTMLAnchorElement;
        el.click = clickSpy;
      }
      return el;
    }) as typeof document.createElement);

    const { unmount } = render(<Workbench />);
    const fileInput = screen.getByLabelText("Select floor plan image");
    const originalFile = new File(
      [new Uint8Array([137, 80, 78, 71])],
      "My Floor Plan (1).png",
      { type: "image/png" }
    );

    fireEvent.change(fileInput, { target: { files: [originalFile] } });
    fireEvent.click(screen.getByRole("button", { name: "Process Floor Plan" }));

    await waitFor(() => {
      expect(screen.getByTestId("workbench-status").textContent).toBe("Success");
    });

    const downloadBtn = screen.getByRole("button", { name: "Download SVG" });
    fireEvent.click(downloadBtn);

    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(lastDownloadAnchor).not.toBeNull();
    expect(lastDownloadAnchor!.download).toBe("My_Floor_Plan_1.svg");
    expect(buildSvgDownloadFilename("plan with spaces!.jpeg")).toBe("plan_with_spaces.svg");

    // Download temporary URL was revoked immediately; raster + SVG preview URLs revoke on unmount.
    expect(revokedUrls.length).toBeGreaterThanOrEqual(1);
    unmount();
    expect(revokedUrls.length).toBeGreaterThanOrEqual(createdUrls.length);
  });

  it("12. inspects read-only formatted IR v1.0 JSON and copies it to clipboard", async () => {
    const sample = makeSampleSuccessResponse();
    globalThis.fetch = vi.fn(async () => {
      return new Response(JSON.stringify(sample), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as unknown as typeof fetch;

    const writeTextMock = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: writeTextMock },
      configurable: true,
    });

    render(<Workbench />);
    const fileInput = screen.getByLabelText("Select floor plan image");
    fireEvent.change(fileInput, {
      target: {
        files: [new File([new Uint8Array([137, 80, 78, 71])], "plan.png", { type: "image/png" })],
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "Process Floor Plan" }));

    await waitFor(() => {
      expect(screen.getByTestId("workbench-status").textContent).toBe("Success");
    });

    const toggleBtn = screen.getByRole("button", { name: "Inspect JSON" });
    expect(toggleBtn.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggleBtn);
    expect(toggleBtn.getAttribute("aria-expanded")).toBe("true");

    const pre = screen.getByText((content) => content.includes('"cartesian_y_up"'));
    expect(pre.textContent).toBe(JSON.stringify(sample.data.ir_document, null, 2));

    fireEvent.click(screen.getByRole("button", { name: "Copy JSON" }));
    await waitFor(() => {
      expect(writeTextMock).toHaveBeenCalledWith(
        JSON.stringify(sample.data.ir_document, null, 2)
      );
    });
  });

  it("13. parses SVG viewBox accurately and derives aspect ratio without raster fallback", async () => {
    const parsedNeg = parseSvgViewBox("-2500.5 -6800.75 10001 8001");
    expect(parsedNeg).toEqual({
      minX: -2500.5,
      minY: -6800.75,
      width: 10001,
      height: 8001,
      aspectRatio: 10001 / 8001,
    });

    expect(parseSvgViewBox("0 0 0 100")).toBeNull();
    expect(parseSvgViewBox("0 0 100 -50")).toBeNull();
    expect(parseSvgViewBox("0 0 NaN 100")).toBeNull();
    expect(parseSvgViewBox("0 0 100")).toBeNull();
    expect(parseSvgViewBox("")).toBeNull();

    // Non-raster aspect ratio (1600x900) vs negative origin
    const { rerender } = render(
      <SVGPreview
        svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="-200 -900 1600 900"></svg>'
        isLoading={false}
        svgViewBox="-200 -900 1600 900"
      />
    );
    const svgImg = (await waitFor(() =>
      screen.getByAltText("Generated SVG vector floor plan preview")
    )) as HTMLImageElement;
    expect(svgImg.style.aspectRatio).toBe("1600 / 900");

    // Malformed viewBox does not fall back to unrelated raster dimensions
    rerender(
      <SVGPreview
        svg='<svg xmlns="http://www.w3.org/2000/svg"></svg>'
        isLoading={false}
        svgViewBox="bad viewbox"
      />
    );
    expect(
      screen.getByText(/SVG viewBox metadata is missing or invalid/)
    ).toBeTruthy();
  });

  it("14. aligns mismatched PNG/JPEG MIME from magic bytes and blocks disguised WebP", async () => {
    const sample = makeSampleSuccessResponse();
    const fetchMock = vi.fn(async () => {
      return new Response(JSON.stringify(sample), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    // Real 8-byte PNG signature named .jpg (browser reports image/jpeg)
    const pngBytesAsJpg = new File(
      [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])],
      "floor.jpg",
      { type: "image/jpeg" }
    );
    await processFloorPlan(pngBytesAsJpg, { baseUrl: "http://127.0.0.1:4000" });
    const call = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const sent = (call[1].body as FormData).get("file") as File;
    expect(sent.type).toBe("image/png");

    // WebP bytes disguised as .jpg
    const webpFile = new File(
      [new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x24, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])],
      "fake.jpg",
      { type: "image/jpeg" }
    );
    await expect(
      processFloorPlan(webpFile, { baseUrl: "http://127.0.0.1:4000" })
    ).rejects.toThrow(/WebP/);
  });
});
