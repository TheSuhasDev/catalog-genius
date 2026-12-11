"""Train and calibrate a CLIP ViT-B/32 + LogisticRegression + Isotonic authenticity detector."""

from __future__ import annotations

import json
import os
import sys
import time
from collections import Counter
from pathlib import Path
from typing import Any, Dict, List, Tuple

import joblib
import numpy as np
import open_clip
import torch
from datasets import load_dataset
from PIL import Image
from sklearn.isotonic import IsotonicRegression
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score
from sklearn.model_selection import train_test_split

AI_DIR = Path(__file__).resolve().parent
ROOT_DIR = AI_DIR.parent
DATASETS_DIR = ROOT_DIR / "datasets"
TESTSET_DIR = ROOT_DIR / "testset"
OUTPUTS_DIR = AI_DIR / "outputs"
MODELS_DIR = AI_DIR / "models"

HELD_OUT_GENERATOR = "Midjourney"
PARQUET_PATH = DATASETS_DIR / "tiny_genimage" / "validation-00000-of-00004.parquet"
CLIP_MODEL_NAME = "ViT-B-32"
CLIP_PRETRAINED = "openai"
SEED = 42


def _collect_local_ai_images() -> List[Tuple[Image.Image, int, str]]:
    items: List[Tuple[Image.Image, int, str]] = []
    if not OUTPUTS_DIR.exists():
        return items
    for p in sorted(OUTPUTS_DIR.iterdir()):
        if not p.is_file() or p.suffix.lower() not in (".png", ".jpg", ".jpeg", ".webp"):
            continue
        name_l = p.name.lower()
        # Exclude binary cutout masks and cropped original cutouts
        if name_l.endswith("_mask.png") or name_l.endswith("_cutout.png"):
            continue
        try:
            with Image.open(p) as im:
                items.append((im.convert("RGB"), 1, "local_output"))
        except Exception:
            continue
    return items


def _collect_testset_real_images() -> List[Tuple[Image.Image, int, str]]:
    """Collect verified real camera photos from testset/, excluding synthetic benchmark PNG mockups."""
    items: List[Tuple[Image.Image, int, str]] = []
    if not TESTSET_DIR.exists():
        return items
    synthetic_names: set[str] = set()
    manifest_file = TESTSET_DIR / "manifest.json"
    if manifest_file.exists():
        try:
            for entry in json.loads(manifest_file.read_text(encoding="utf-8")):
                if isinstance(entry, dict) and entry.get("filename"):
                    synthetic_names.add(str(entry["filename"]).lower())
        except Exception:
            pass
    for p in sorted(TESTSET_DIR.rglob("*")):
        if not p.is_file() or p.suffix.lower() not in (".png", ".jpg", ".jpeg", ".webp"):
            continue
        if p.name.lower() in synthetic_names:
            continue
        try:
            with Image.open(p) as im:
                items.append((im.convert("RGB"), 0, "testset_real"))
        except Exception:
            continue
    return items


def _embed_images(images: List[Image.Image], batch_size: int = 64) -> np.ndarray:
    device = "cuda" if torch.cuda.is_available() else "cpu"
    model, _, preprocess = open_clip.create_model_and_transforms(
        CLIP_MODEL_NAME, pretrained=CLIP_PRETRAINED
    )
    model.eval().to(device)

    all_feats: List[np.ndarray] = []
    with torch.no_grad():
        for start in range(0, len(images), batch_size):
            batch = images[start : start + batch_size]
            tensors = torch.stack([preprocess(im) for im in batch]).to(device)
            feats = model.encode_image(tensors)
            feats = feats / feats.norm(dim=-1, keepdim=True)
            all_feats.append(feats.float().cpu().numpy())

    return np.vstack(all_feats)


def main() -> None:
    t0 = time.perf_counter()
    MODELS_DIR.mkdir(parents=True, exist_ok=True)
    OUTPUTS_DIR.mkdir(parents=True, exist_ok=True)

    if not PARQUET_PATH.exists():
        raise FileNotFoundError(
            f"Missing dataset shard at {PARQUET_PATH}. Download validation-00000-of-00004.parquet first."
        )

    ds = load_dataset(
        "parquet",
        data_files=str(PARQUET_PATH),
        split="train",
        cache_dir=str(DATASETS_DIR / "hf_cache"),
    )
    gen_feature = ds.features["generator"]
    gen_names = list(getattr(gen_feature, "names", []))

    main_images: List[Image.Image] = []
    main_labels: List[int] = []
    main_gens: List[str] = []

    held_images: List[Image.Image] = []
    held_labels: List[int] = []

    for row in ds:
        img = row["image"].convert("RGB")
        label = int(row["label"])  # 0=real, 1=fake
        gen_idx = int(row["generator"])
        gen_name = gen_names[gen_idx] if 0 <= gen_idx < len(gen_names) else str(gen_idx)

        if gen_name == HELD_OUT_GENERATOR:
            held_images.append(img)
            held_labels.append(label)
        else:
            main_images.append(img)
            main_labels.append(label)
            main_gens.append(gen_name)

    local_ai = _collect_local_ai_images()
    local_real = _collect_testset_real_images()
    for im, lbl, gname in local_ai + local_real:
        main_images.append(im)
        main_labels.append(lbl)
        main_gens.append(gname)

    print(
        f"Loaded dataset: main={len(main_images)} (labels={dict(Counter(main_labels))}), "
        f"held_out[{HELD_OUT_GENERATOR}]={len(held_images)}, "
        f"local_ai={len(local_ai)}, testset_real={len(local_real)}"
    )

    print("Embedding images with CLIP ViT-B/32...")
    X_all = _embed_images(main_images + held_images, batch_size=64)
    X_main = X_all[: len(main_images)]
    y_main = np.array(main_labels, dtype=np.int64)
    X_held = X_all[len(main_images) :]
    y_held = np.array(held_labels, dtype=np.int64)

    # Hold out 20% for testing BEFORE any fitting or calibration
    X_train_val, X_test, y_train_val, y_test = train_test_split(
        X_main, y_main, test_size=0.20, random_state=SEED, stratify=y_main
    )
    # Split remaining 80% into train (80%) and val calibration (20%)
    X_train, X_val, y_train, y_val = train_test_split(
        X_train_val, y_train_val, test_size=0.20, random_state=SEED, stratify=y_train_val
    )

    # Train LogisticRegression + calibrate with IsotonicRegression on val
    clf = LogisticRegression(max_iter=1000, C=1.0, random_state=SEED)
    clf.fit(X_train, y_train)

    val_raw_probs = clf.predict_proba(X_val)[:, 1]
    iso = IsotonicRegression(out_of_bounds="clip")
    iso.fit(val_raw_probs, y_val)

    def predict_calibrated(X: np.ndarray) -> np.ndarray:
        raw = clf.predict_proba(X)[:, 1]
        return np.clip(iso.predict(raw), 0.0, 1.0)

    # Sweep "likely_ai" threshold strictly on validation split (not test split)
    val_probs = predict_calibrated(X_val)
    val_real_mask = y_val == 0
    val_ai_mask = y_val == 1
    thresholds = [round(0.50 + 0.05 * i, 2) for i in range(9)]  # 0.50 .. 0.90
    val_sweep: List[Dict[str, Any]] = []
    chosen_threshold: Optional[float] = None
    for thr in thresholds:
        fa_val = float(np.mean(val_probs[val_real_mask] > thr)) if np.any(val_real_mask) else 0.0
        rec_val = float(np.mean(val_probs[val_ai_mask] > thr)) if np.any(val_ai_mask) else 0.0
        inc_val = float(np.mean((val_probs >= 0.35) & (val_probs <= thr)))
        val_sweep.append(
            {
                "threshold": thr,
                "false_accusation_rate": round(fa_val, 4),
                "ai_recall": round(rec_val, 4),
                "inconclusive_rate": round(inc_val, 4),
            }
        )
        if chosen_threshold is None and fa_val <= 0.05:
            chosen_threshold = thr

    if chosen_threshold is None:
        chosen_threshold = thresholds[-1]

    # Evaluate honestly on untouched test split
    test_probs = predict_calibrated(X_test)
    test_preds_05 = (test_probs >= 0.50).astype(np.int64)
    test_preds_thr = (test_probs > chosen_threshold).astype(np.int64)
    test_accuracy_05 = float(accuracy_score(y_test, test_preds_05))
    test_accuracy_thr = float(accuracy_score(y_test, test_preds_thr))

    real_mask = y_test == 0
    ai_mask = y_test == 1
    decisive_mask = (test_probs < 0.35) | (test_probs > chosen_threshold)
    test_decisive_accuracy = (
        float(accuracy_score(y_test[decisive_mask], (test_probs[decisive_mask] > chosen_threshold).astype(np.int64)))
        if np.any(decisive_mask)
        else 0.0
    )

    false_acc_chosen = float(np.mean(test_probs[real_mask] > chosen_threshold)) if np.any(real_mask) else 0.0
    false_acc_prev_065 = float(np.mean(test_probs[real_mask] > 0.65)) if np.any(real_mask) else 0.0
    false_acc_050 = float(np.mean(test_probs[real_mask] >= 0.50)) if np.any(real_mask) else 0.0
    ai_recall_chosen = float(np.mean(test_probs[ai_mask] > chosen_threshold)) if np.any(ai_mask) else 0.0
    ai_recall_prev_065 = float(np.mean(test_probs[ai_mask] > 0.65)) if np.any(ai_mask) else 0.0
    inconclusive_rate_test = float(np.mean((test_probs >= 0.35) & (test_probs <= chosen_threshold)))
    inconclusive_rate_prev_065 = float(np.mean((test_probs >= 0.35) & (test_probs <= 0.65)))

    # Evaluate on completely held-out generator
    held_probs = predict_calibrated(X_held)
    held_preds_05 = (held_probs >= 0.50).astype(np.int64)
    held_preds_thr = (held_probs > chosen_threshold).astype(np.int64)
    held_accuracy_05 = float(accuracy_score(y_held, held_preds_05)) if len(y_held) else 0.0
    held_accuracy_thr = float(accuracy_score(y_held, held_preds_thr)) if len(y_held) else 0.0
    held_likely_ai_rate = float(np.mean(held_probs > chosen_threshold)) if len(held_probs) else 0.0
    held_inconclusive_rate = (
        float(np.mean((held_probs >= 0.35) & (held_probs <= chosen_threshold))) if len(held_probs) else 0.0
    )
    held_likely_real_rate = float(np.mean(held_probs < 0.35)) if len(held_probs) else 0.0

    # Save trained bundle to ai/models/
    model_path = MODELS_DIR / "authenticity_clf.joblib"
    joblib.dump(
        {
            "classifier": clf,
            "calibrator": iso,
            "clip_model": CLIP_MODEL_NAME,
            "clip_pretrained": CLIP_PRETRAINED,
            "held_out_generator": HELD_OUT_GENERATOR,
            "likely_real_threshold": 0.35,
            "likely_ai_threshold": float(chosen_threshold),
        },
        model_path,
    )

    elapsed = round(time.perf_counter() - t0, 2)
    report: Dict[str, Any] = {
        "dataset": {
            "name": "TheKernel01/Tiny-GenImage (validation shard 0)",
            "source": "https://huggingface.co/datasets/TheKernel01/Tiny-GenImage",
            "licence": "CC BY-NC-SA 4.0 (non-commercial research dataset)",
            "commercial_use": "no (dataset is CC BY-NC-SA 4.0; model must be retrained on commercial data before commercial launch)",
            "main_examples": int(len(main_images)),
            "main_class_counts": {"real": int((y_main == 0).sum()), "ai": int((y_main == 1).sum())},
            "generators_in_train_val_test": sorted(set(main_gens) - {"Real", "testset_real"}),
            "local_ai_images_added": len(local_ai),
            "testset_real_images_added": len(local_real),
        },
        "splits": {
            "train": int(len(X_train)),
            "val_calibration": int(len(X_val)),
            "test": int(len(X_test)),
            "held_out_generator_test": int(len(X_held)),
        },
        "calibration": {
            "likely_real_below": 0.35,
            "chosen_likely_ai_above": float(chosen_threshold),
            "selection_rule": "lowest threshold in [0.50..0.90] step 0.05 with <= 5% false accusations on val real split",
            "validation_sweep": val_sweep,
        },
        "metrics": {
            "test_accuracy_at_chosen_threshold": round(test_accuracy_thr, 4),
            "test_accuracy_at_0_50": round(test_accuracy_05, 4),
            "test_decisive_accuracy": round(test_decisive_accuracy, 4),
            "false_accusation_rate_real_above_chosen": round(false_acc_chosen, 4),
            "ai_recall_above_chosen": round(ai_recall_chosen, 4),
            "inconclusive_rate_test": round(inconclusive_rate_test, 4),
            "previous_0_65_comparison": {
                "false_accusation_rate_real_above_0_65": round(false_acc_prev_065, 4),
                "false_accusation_rate_real_above_0_50": round(false_acc_050, 4),
                "ai_recall_above_0_65": round(ai_recall_prev_065, 4),
                "inconclusive_rate_test_0_35_to_0_65": round(inconclusive_rate_prev_065, 4),
            },
            "held_out_generator": {
                "name": HELD_OUT_GENERATOR,
                "count": int(len(y_held)),
                "accuracy_at_chosen_threshold": round(held_accuracy_thr, 4),
                "accuracy_at_0_50": round(held_accuracy_05, 4),
                "likely_ai_rate_above_chosen": round(held_likely_ai_rate, 4),
                "inconclusive_rate_0_35_to_chosen": round(held_inconclusive_rate, 4),
                "likely_real_rate_below_0_35": round(held_likely_real_rate, 4),
                "mean_score": round(float(np.mean(held_probs)), 4),
            },
        },
        "reliability_summary": (
            f"Calibrated CLIP ViT-B/32 logistic regression trained on {len(X_train)} images and "
            f"isotonic-calibrated on {len(X_val)} images. Selecting threshold > {chosen_threshold:.2f} "
            f"on the validation split reduces the test false-accusation rate on real photos from "
            f"{false_acc_prev_065 * 100:.2f}% to {false_acc_chosen * 100:.2f}% (test accuracy "
            f"{test_accuracy_thr * 100:.2f}% at >{chosen_threshold:.2f}, inconclusive share "
            f"{inconclusive_rate_test * 100:.2f}%, held-out '{HELD_OUT_GENERATOR}' accuracy "
            f"{held_accuracy_thr * 100:.2f}%). Training data uses TheKernel01/Tiny-GenImage (CC BY-NC-SA 4.0, non-commercial)."
        ),
        "training_seconds": elapsed,
    }

    report_path = OUTPUTS_DIR / "authenticity_report.json"
    report_path.write_text(json.dumps(report, indent=2), encoding="utf-8")

    print("Saved model to:", model_path)
    print("Report:", json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
