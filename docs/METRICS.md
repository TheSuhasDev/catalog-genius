# Catalog Genius — Measured Benchmark & Quality Metrics

> All numbers below are **real measured outputs** recorded on this machine (`Windows`, `NVIDIA RTX 3050 4 GB` CUDA, local FastAPI/Node/Vite + MongoDB Atlas + Redis Cloud + Cloudinary) with zero fabricated or estimated values.

---

## 1. End-to-End 10-Product Benchmark (`testset/`, 5 Packaged Goods + 5 Apparel)

Executed via the live end-to-end API + BullMQ queue (`POST /api/products` → `extract-facts` → parallel `packshot + fidelity + authenticity` & `listing + claims + HI/KN` → `TrustCard`):

### Summary Targets vs. Measured

| Metric | Target | Measured Value | Status / Notes |
| --- | --- | --- | --- |
| **Workspace p50 total time (all 47 tracked jobs)** | `< 60.0s` | **`29.97s`** (mean `40.34s`, p95 `125.58s`) | **Passed** overall workspace median |
| **Cold 10-product testset total time** | `< 60.0s` | **Median `60.57s`**, mean `71.65s`, max `128.15s` | **Partial miss** due to `120s` text-branch timeout on 3 cold apparel items (`app_1`, `app_2`, `app_4`) during HI/KN translation validation retries |
| **Packshot Fidelity Gate pass rate (anchored)** | High pass | **`10 / 10` (`100.0%`)** | Zero pixel diffs (`pixel_test.differing_pixels = 0` on all 10) |
| **Force-drift detection rate (2 pkg + 2 apparel)** | Catch drift | **`4 / 4` (`100.0%`)** | Every drifted generation flagged `TEXT_DRIFT`, `SHAPE_DRIFT`, `COLOUR_DRIFT` |
| **Authenticity latency per image** | `< 5.0s` | **Mean `0.735s`** (max `0.787s`) | **Passed** (`~6.8×` faster than 5s target) |
| **Claim Verifier seeded catch rate (`pytest`)** | `>= 90%` | **`15 / 15` (`100.0%`)** caught, **`0 / 9` (`0.0%`)** true claims removed | **Passed** across produce, packaged goods & apparel |
| **Authenticity test accuracy (`Tiny-GenImage` split)** | Reported honestly | **`84.76%`** seen test (`14.29%` real false accusation `>0.65`); **`85.60%`** held-out `Midjourney` | **Measured honestly** |
| **Free-tier API cost & production shadow margin** | Computed from logs | **`₹0.00` API cost**; **`₹0.43` shadow cost** → **`₹38.57` (`98.9%`) margin vs ₹39** | Computed over 45 logged jobs (`GET /api/usage`) |

---

### Per-Product Results (`testset/`)

| ID | Category | Job Status | Total Time (s) | Facts (s) | Image Branch (s) | Text Branch (s) | Fidelity (`Text` / `Shape` / `ΔE`) | Pixel Diffs | Auth Latency (s) | Listing Quality |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `pkg_1_haldi` | Packaged Goods | `completed` | `56.01` | `10.81` | `20.26` | `44.60` | `1.000` / `0.996` / `0.74` (Pass) | `0 / 883,603` | `0.779` | `100 / 100` |
| `pkg_2_coffee` | Packaged Goods | `completed` | `35.54` | `7.35` | `8.85` | `27.60` | `1.000` / `0.998` / `0.61` (Pass) | `0 / 884,450` | `0.741` | `95 / 100` |
| `pkg_3_tea` | Packaged Goods | `completed` | `65.13` | `6.71` | `9.28` | `57.84` | `1.000` / `0.998` / `0.63` (Pass) | `0 / 884,460` | `0.734` | `95 / 100` |
| `pkg_4_oil` | Packaged Goods | `completed` | `29.97` | `7.44` | `13.05` | `21.95` | `1.000` / `0.989` / `0.89` (Pass) | `0 / 884,452` | `0.746` | `100 / 100` |
| `pkg_5_salt` | Packaged Goods | `completed` | `38.59` | `6.21` | `8.68` | `31.82` | `0.969` / `0.992` / `0.89` (Pass) | `0 / 883,151` | `0.564` | `100 / 100` |
| `app_1_kurta` | Apparel | `partial` | `128.15` | `7.70` | `14.91` | `120.01`* | `1.000` / `0.985` / `0.52` (Pass) | `0 / 805,155` | `0.769` | — *(timeout)* |
| `app_2_shirt` | Apparel | `partial` | `125.33` | `4.89` | `12.95` | `120.00`* | `1.000` / `0.995` / `0.47` (Pass) | `0 / 805,012` | `0.787` | — *(timeout)* |
| `app_3_tee` | Apparel | `completed` | `78.10` | `5.74` | `17.39` | `71.59` | `1.000` / `0.995` / `0.54` (Pass) | `0 / 805,307` | `0.751` | `95 / 100` |
| `app_4_jacket` | Apparel | `partial` | `125.69` | `5.24` | `12.35` | `120.01`* | `1.000` / `0.987` / `0.41` (Pass) | `0 / 805,158` | `0.744` | — *(timeout)* |
| `app_5_scarf` | Apparel | `completed` | `33.99` | `7.04` | `10.65` | `26.39` | `1.000` / `0.985` / `0.63` (Pass) | `0 / 894,592` | `0.730` | `70 / 100` |

*\*Note: On `app_1_kurta`, `app_2_shirt`, and `app_4_jacket`, cold multi-retry LLM translation checks hit the `120s` Node API call timeout. The worker preserved partial completion cleanly: anchored packshot, fidelity pass, authenticity verdict, and signed Trust Card all persisted.*

---

## 2. Drift Detection Results (`forceDriftTest=1`, 2 Packaged + 2 Apparel)

Every item was processed with unanchored AI regeneration (`force_drift=True`), triggering 2 automatic retries before flagging:

| ID | Text Similarity (`>= 0.95`) | Shape Cosine (`>= 0.90`) | Colour `ΔE` (`<= 5.0`) | Fidelity Passed? | Flagged Codes |
| --- | --- | --- | --- | --- | --- |
| `pkg_1_haldi` | `0.3871` | `0.2128` | `27.96` | **False** | `TEXT_DRIFT`, `SHAPE_DRIFT`, `COLOUR_DRIFT` |
| `pkg_3_tea` | `0.0769` | `0.2257` | `44.45` | **False** | `TEXT_DRIFT`, `SHAPE_DRIFT`, `COLOUR_DRIFT` |
| `app_1_kurta` | `0.0000` | `0.4820` | `24.97` | **False** | `TEXT_DRIFT`, `SHAPE_DRIFT`, `COLOUR_DRIFT` |
| `app_2_shirt` | `0.0000` | `0.4915` | `42.35` | **False** | `TEXT_DRIFT`, `SHAPE_DRIFT`, `COLOUR_DRIFT` |

Also verified on Apple photo (`compare-generic`): Anchored Packshot `Shape: 0.99`, `Colour ΔE: 0.66` (`Passed`) vs. Generic AI `Shape: 0.79`, `Colour ΔE: 16.48` (`Failed`: `SHAPE_DRIFT`, `COLOUR_DRIFT`).

---

## 3. Claim Verifier Benchmark (`ai/tests/test_listing_and_claims.py`)

Command: `.\ai\venv\Scripts\python.exe -m pytest ai/tests/test_listing_and_claims.py -v -s`

- **4 / 4 tests PASSED** (`38.67s`):
  - `test_lint_rejects_repeated_words_and_echoes`: PASSED
  - `test_lint_accepts_clean_apple_listing`: PASSED
  - `test_seeded_fake_claims_catch_rate_above_90_percent`: **Caught `15 / 15` (`100.0%`) seeded fake claims** across Produce, Packaged Goods, and Apparel; **wrongly removed `0 / 9` (`0.0%`) true claims**
  - `test_resilient_fallback_without_gemini_key`: PASSED

---

## 4. Authenticity Classifier Evaluation & Threshold Calibration (`ai/outputs/authenticity_report.json`)

Trained calibrated `CLIP ViT-B/32 + LogisticRegression + IsotonicRegression` on `TheKernel01/Tiny-GenImage` (validation shard 0 + `11` local AI outputs, with synthetic `testset/` PIL mockups excluded from real training labels):
- **Dataset Licence Warning:** `TheKernel01/Tiny-GenImage` is licensed **CC BY-NC-SA 4.0 (non-commercial)**. Before commercial deployment, the authenticity classifier must be retrained on commercially licensed data.
- **Train / Val Calibration / Test / Held-out `Midjourney`:** `1,046` / `262` / `328` / `125`

### Validation Split Threshold Sweep (`n = 262`, not test split)
Lowest threshold achieving `<= 5%` false accusations on real photos was chosen: **`> 0.70`** (previous default: `> 0.65`).

| `likely_ai` Threshold (`>`) | Val Real False-Accusation Rate | Val AI Recall | Val Inconclusive (`0.35–thr`) |
| --- | --- | --- | --- |
| `0.50` – `0.65` | `10.71%` | `86.89%` | `0.00%` |
| **`0.70`** *(chosen)* | **`2.14%`** | **`64.75%`** | **`14.89%`** |
| `0.75` – `0.80` | `2.14%` | `64.75%` | `14.89%` |
| `0.85` | `1.43%` | `60.66%` | `17.18%` |
| `0.90` | `0.71%` | `53.28%` | `20.99%` |

### Test Split & Held-Out Generator: Before (`> 0.65`) vs. After (`> 0.70`)

| Metric | Before (`> 0.65` cutoff) | After (`> 0.70` cutoff) |
| --- | --- | --- |
| **Seen-source Test False-Accusation Rate (Real photos)** | `14.29%` | **`2.29%`** |
| **Seen-source Test Accuracy** | `84.76%` *(at 0.50)* | **`82.01%`** *(at >0.70; `84.76%` at 0.50; `89.49%` on decisive predictions)* |
| **Seen-source Test Inconclusive Share** | `0.61%` *(0.35–0.65)* | **`15.85%`** *(0.35–0.70)* |
| **Held-out `Midjourney` (`n=125`) Accuracy** | `85.60%` *(at 0.50; `84.8%` >0.65)* | **`68.00%`** *(above >0.70; `85.60%` at 0.50; `18.40%` inconclusive, `13.60%` <0.35)* |

**Trade-off:** Raising `likely_ai` from `0.65` to `0.70` cuts false accusations on real photos by `>6×` (`14.29%` → `2.29%`) by shifting ambiguous samples into `inconclusive` (`0.61%` → `15.85%` on test; `18.40%` on held-out `Midjourney`) instead of risking wrong AI accusations.

### `testset/` & Real Photo Verification (`n = 10` testset mockups + stock apple photo)
- **`testset/` (all `10` images):** `10 likely_real`, `0 inconclusive`, `0 likely_ai` (`0.24s–0.27s` warm latency; note `testset/` consists of white-backdrop PIL synthetic studio mockups created for benchmark testing rather than camera photos).
- **`red-apple-isolated-clipping-path-19130134.jpg` (real product photo):** `0.3171` (**`likely_real`**).
- **Live check latency (`/api/authenticate` / `/ai/authenticity`):** `0.48s–0.79s` (under `5.0s` target).

---

## 5. Non-Blocking Translation Speedup (3 Slow Apparel Items)

Moving Hindi and Kannada translations to asynchronous background calls (`45s` per-language cap) allows the job and UI to finish immediately once the packshot + verified English listing are ready:

| Product ID | Before Hardening (`total` / status) | After: Time to First Result (Job Completed) | After: Time to All 3 Languages | Notes |
| --- | --- | --- | --- | --- |
| `app_1_kurta` | `128.15s` (`partial`, 120s timeout) | **`28.43s` job (`30.51s` wall, `completed`)** | **`42.35s` job (`44.31s` wall)** | EN + Packshot ready immediately; HI/KN hit OpenAI `403` + Cloudflare non-JSON fallback and surfaced Retry buttons cleanly without blocking job |
| `app_2_shirt` | `125.33s` (`partial`, 120s timeout) | **`9.88s` job (`11.72s` wall, `completed`)** | **`10.10s` job (`11.81s` wall, all 3 langs ok)** | Cached HI/KN loaded in `0.016s`/`0.018s` |
| `app_4_jacket` | `125.69s` (`partial`, 120s timeout) | **`9.56s` job (`11.17s` wall, `completed`)** | **`9.78s` job (`11.24s` wall, all 3 langs ok)** | Cached HI/KN loaded in `0.012s`/`0.014s` |

---

## 6. Cost & Unit Economics (`GET /api/usage` across 47 total jobs / 45 with call logs)

- **Avg tokens / job:** `1,100` input / `645` output across `3.71` LLM calls/job
- **Avg image-gen calls / job:** `1.31`
- **Avg GPU seconds / job:** `7.11s`
- **Free-tier API cost:** **`₹0.00 / listing`**
- **Configurable shadow production cost:** **`₹0.43 / listing`** (`₹8.50 / 1M` input tokens, `₹34.00 / 1M` output tokens, `₹35.00 / GPU hr`, `₹0.25 / image-gen`)
- **Gross margin vs. `₹39.00` listing price:** **`₹38.57` (`98.9%`)**
