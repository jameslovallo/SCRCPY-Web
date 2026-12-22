const OUTPUT_SIZE = 128;
const ALPHA_TRIM_THRESHOLD = 16;
const ALPHA_OPAQUE_THRESHOLD = 200;
const FULL_SHAPE_FILL_RATIO = 0.88;
const MAX_COVER_ASPECT = 1.2;
const CONTAIN_SCALE = 0.64;

interface IconMetrics {
  minX: number;
  minY: number;
  width: number;
  height: number;
  fillRatio: number;
  meanLuminance: number;
}

function analyzeIcon(imageData: ImageData): IconMetrics | null {
  const { data, width, height } = imageData;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y += 1) {
    const rowOffset = y * width * 4;
    for (let x = 0; x < width; x += 1) {
      const alpha = data[rowOffset + x * 4 + 3];
      if (alpha > ALPHA_TRIM_THRESHOLD) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    return null;
  }

  const boxW = maxX - minX + 1;
  const boxH = maxY - minY + 1;
  const centerX = minX + boxW / 2;
  const centerY = minY + boxH / 2;
  const sampleRadius = Math.min(boxW, boxH) * 0.42;
  const sampleRadiusSq = sampleRadius * sampleRadius;

  let circlePixels = 0;
  let opaqueCirclePixels = 0;
  let luminanceSum = 0;
  let luminanceCount = 0;

  for (let y = minY; y <= maxY; y += 1) {
    const dy = y + 0.5 - centerY;
    const rowOffset = y * width * 4;
    for (let x = minX; x <= maxX; x += 1) {
      const idx = rowOffset + x * 4;
      const alpha = data[idx + 3];
      if (alpha > ALPHA_OPAQUE_THRESHOLD) {
        luminanceSum += 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
        luminanceCount += 1;
      }

      const dx = x + 0.5 - centerX;
      if (dx * dx + dy * dy <= sampleRadiusSq) {
        circlePixels += 1;
        if (alpha > ALPHA_OPAQUE_THRESHOLD) {
          opaqueCirclePixels += 1;
        }
      }
    }
  }

  return {
    minX,
    minY,
    width: boxW,
    height: boxH,
    fillRatio: circlePixels > 0 ? opaqueCirclePixels / circlePixels : 0,
    meanLuminance: luminanceCount > 0 ? luminanceSum / luminanceCount : 128,
  };
}

function loadBitmap(blob: Blob): Promise<ImageBitmap | HTMLImageElement> {
  if (typeof createImageBitmap === "function") {
    return createImageBitmap(blob);
  }
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Could not decode icon image."));
    };
    img.src = url;
  });
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), "image/png");
  });
}

/**
 * Normalizes mixed Android app icons (circles, rounded rectangles, inset squares,
 * and floating transparent glyphs) into a uniform circular icon in the browser.
 */
export async function normalizeAppIconBlob(sourceBlob: Blob): Promise<Blob> {
  try {
    const source = await loadBitmap(sourceBlob);
    const srcW = source.width;
    const srcH = source.height;
    if (!srcW || !srcH) {
      if ("close" in source) source.close();
      return sourceBlob;
    }

    const workCanvas = document.createElement("canvas");
    workCanvas.width = srcW;
    workCanvas.height = srcH;
    const workCtx = workCanvas.getContext("2d", { willReadFrequently: true });
    if (!workCtx) {
      if ("close" in source) source.close();
      return sourceBlob;
    }
    workCtx.drawImage(source, 0, 0);
    if ("close" in source) source.close();

    const metrics = analyzeIcon(workCtx.getImageData(0, 0, srcW, srcH));
    if (!metrics) {
      return sourceBlob;
    }

    const outCanvas = document.createElement("canvas");
    outCanvas.width = OUTPUT_SIZE;
    outCanvas.height = OUTPUT_SIZE;
    const outCtx = outCanvas.getContext("2d");
    if (!outCtx) {
      return sourceBlob;
    }

    const half = OUTPUT_SIZE / 2;
    outCtx.save();
    outCtx.beginPath();
    outCtx.arc(half, half, half, 0, Math.PI * 2);
    outCtx.closePath();
    outCtx.clip();

    const aspect = Math.max(metrics.width / metrics.height, metrics.height / metrics.width);
    const isFullShape =
      metrics.fillRatio >= FULL_SHAPE_FILL_RATIO && aspect <= MAX_COVER_ASPECT;

    if (isFullShape) {
      // Trim transparent margins and scale to cover the circular mask edge-to-edge.
      const scale = Math.max(OUTPUT_SIZE / metrics.width, OUTPUT_SIZE / metrics.height);
      const drawW = metrics.width * scale;
      const drawH = metrics.height * scale;
      outCtx.drawImage(
        workCanvas,
        metrics.minX,
        metrics.minY,
        metrics.width,
        metrics.height,
        (OUTPUT_SIZE - drawW) / 2,
        (OUTPUT_SIZE - drawH) / 2,
        drawW,
        drawH,
      );
    } else {
      // Floating/transparent or wide logo: place inside a contrasting circular badge.
      outCtx.fillStyle = metrics.meanLuminance < 90 ? "#F1F5F9" : "#1E293B";
      outCtx.fillRect(0, 0, OUTPUT_SIZE, OUTPUT_SIZE);

      const target = OUTPUT_SIZE * CONTAIN_SCALE;
      const scale = Math.min(target / metrics.width, target / metrics.height);
      const drawW = metrics.width * scale;
      const drawH = metrics.height * scale;
      outCtx.drawImage(
        workCanvas,
        metrics.minX,
        metrics.minY,
        metrics.width,
        metrics.height,
        (OUTPUT_SIZE - drawW) / 2,
        (OUTPUT_SIZE - drawH) / 2,
        drawW,
        drawH,
      );
    }

    outCtx.restore();

    const normalized = await canvasToPngBlob(outCanvas);
    return normalized ?? sourceBlob;
  } catch {
    return sourceBlob;
  }
}
