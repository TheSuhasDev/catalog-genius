// Non-blocking client-side photo quality pre-check (resolution, blur variance, brightness).

export async function analyzePhotoQuality(file) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const w = img.naturalWidth || img.width || 0;
        const h = img.naturalHeight || img.height || 0;
        const tips = [];

        if (Math.min(w, h) < 500) {
          tips.push(`Low resolution (${w}×${h} px) — closer, sharper photos improve text OCR.`);
        }

        // Sample down to 128x128 for fast brightness + Laplacian sharpness check
        const side = 128;
        const canvas = document.createElement("canvas");
        canvas.width = side;
        canvas.height = side;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (ctx) {
          ctx.drawImage(img, 0, 0, side, side);
          const { data } = ctx.getImageData(0, 0, side, side);
          const gray = new Float32Array(side * side);
          let sum = 0;
          for (let i = 0; i < side * side; i += 1) {
            const p = i * 4;
            const lum = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
            gray[i] = lum;
            sum += lum;
          }
          const mean = sum / (side * side);
          if (mean < 45) {
            tips.push("Photo looks quite dark — brighter natural lighting helps colours match.");
          } else if (mean > 242) {
            tips.push("Photo is very bright/washed out — slight exposure reduction keeps pack details crisp.");
          }

          // Simple Laplacian variance for blur estimation
          let lapSum = 0;
          let lapSq = 0;
          let count = 0;
          for (let y = 1; y < side - 1; y += 1) {
            for (let x = 1; x < side - 1; x += 1) {
              const idx = y * side + x;
              const lap =
                gray[idx - side] +
                gray[idx + side] +
                gray[idx - 1] +
                gray[idx + 1] -
                4 * gray[idx];
              lapSum += lap;
              lapSq += lap * lap;
              count += 1;
            }
          }
          const lapMean = lapSum / Math.max(1, count);
          const variance = lapSq / Math.max(1, count) - lapMean * lapMean;
          if (variance < 75) {
            tips.push("Photo appears slightly soft/blurry — steady framing helps printed text pass fidelity.");
          }
        }

        resolve({ width: w, height: h, tips });
      } catch {
        resolve({ width: 0, height: 0, tips: [] });
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve({ width: 0, height: 0, tips: [] });
    };
    img.src = url;
  });
}
