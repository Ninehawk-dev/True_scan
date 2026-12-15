"""Fit a decision rule from labelled test scans.

Isolated on purpose: this reads labelled calibration scans and produces a rule used *only* inside
the calibration section. The live scanner keeps the engine's own thresholds, untouched.

The rule is deliberately simple, and reported with an honest accuracy: leave-one-out, so the
number is measured on scans the rule was not fitted on.
"""
from typing import Literal, Optional

import numpy as np

SCORE_KEYS = ("moire", "color", "correlation", "gradient")
# Measured from the aligned crop, not from the engine's scores: copying flattens fine print
# texture, and on real scans these separate originals from copies where the scores do not.
TEXTURE_KEYS = ("high_freq", "mid_freq", "local_contrast", "roi_px")
TRUTHS = ("original", "counterfeit")
MIN_PER_CLASS = 5        # below this there is nothing to fit
WEIGHTS_MIN_PER_CLASS = 10  # weighing several measures needs more data than one threshold


def _features(sample: dict) -> list[float]:
    scores = sample.get("scores") or {}
    return [float(scores.get(key) or 0.0) for key in SCORE_KEYS]


def _texture(sample: dict) -> list[float]:
    texture = sample.get("texture") or {}
    return [float(texture.get(key) or 0.0) for key in TEXTURE_KEYS]


def has_texture(sample: dict) -> bool:
    texture = sample.get("texture") or {}
    return all(texture.get(key) is not None for key in TEXTURE_KEYS)


def _balanced_accuracy(predicted_genuine: np.ndarray, is_genuine: np.ndarray) -> float:
    """Average of how often genuine and counterfeit are each called right, so an uneven set can't flatter it."""
    parts = []
    for truth_value in (True, False):
        mask = is_genuine == truth_value
        if mask.any():
            parts.append(float((predicted_genuine[mask] == truth_value).mean()))
    return sum(parts) / len(parts) if parts else 0.0


def _best_threshold(confidence: np.ndarray, is_genuine: np.ndarray) -> tuple[float, float]:
    """The confidence cut that separates the two classes best, with its balanced accuracy."""
    candidates = np.unique(confidence)
    midpoints = np.concatenate([[0.0], (candidates[:-1] + candidates[1:]) / 2, [1.0]]) if len(candidates) > 1 else np.array([0.5])
    best_value, best_score = float(midpoints[0]), -1.0
    for value in midpoints:
        score = _balanced_accuracy(confidence >= value, is_genuine)
        if score > best_score:
            best_value, best_score = float(value), score
    return best_value, best_score


def _fit_weights(features: np.ndarray, is_genuine: np.ndarray) -> Optional[dict]:
    """Logistic regression over the given measures, trained by gradient descent."""
    if min(int(is_genuine.sum()), int((~is_genuine).sum())) < WEIGHTS_MIN_PER_CLASS:
        return None
    mean, std = features.mean(axis=0), features.std(axis=0)
    std[std < 1e-6] = 1.0
    x = np.hstack([(features - mean) / std, np.ones((features.shape[0], 1))])
    y = is_genuine.astype(float)
    w = np.zeros(x.shape[1])
    for _ in range(3000):
        prediction = 1.0 / (1.0 + np.exp(-x @ w))
        gradient = x.T @ (prediction - y) / len(y) + 0.01 * np.concatenate([w[:-1], [0.0]])
        w -= 0.5 * gradient
    return {"weights": w[:-1].tolist(), "bias": float(w[-1]), "mean": mean.tolist(), "std": std.tolist()}


def _weights_predict(model: dict, features: np.ndarray) -> np.ndarray:
    x = (features - np.array(model["mean"])) / np.array(model["std"])
    return 1.0 / (1.0 + np.exp(-(x @ np.array(model["weights"]) + model["bias"])))


def fit(samples: list[dict]) -> dict:
    """Build the calibration rule from labelled scans, with a leave-one-out accuracy for both it
    and the engine's own verdict, so the two can be compared fairly."""
    labelled = [s for s in samples if s.get("truth") in TRUTHS]
    genuine_count = sum(s["truth"] == "original" for s in labelled)
    fake_count = len(labelled) - genuine_count
    out = {"kind": "none", "samples": len(labelled), "originals": genuine_count, "counterfeits": fake_count,
           "engine_accuracy": None, "calibrated_accuracy": None, "ready": False,
           "needs": max(MIN_PER_CLASS - genuine_count, 0) + max(MIN_PER_CLASS - fake_count, 0)}
    if genuine_count < MIN_PER_CLASS or fake_count < MIN_PER_CLASS:
        return out

    features = np.array([_features(s) for s in labelled], dtype=float)
    confidence = np.array([float(s.get("confidence") or 0.0) for s in labelled])
    is_genuine = np.array([s["truth"] == "original" for s in labelled])
    engine_genuine = np.array([s.get("engine_verdict") == "AUTHENTIC" for s in labelled])
    out["engine_accuracy"] = round(_balanced_accuracy(engine_genuine, is_genuine), 3)

    measured = sum(has_texture(s) for s in labelled)
    out["measured"] = measured
    out["unmeasured"] = len(labelled) - measured
    # Image detail is only a fair option when every labelled scan has been measured.
    image_features = (np.hstack([features, np.array([_texture(s) for s in labelled], dtype=float)])
                      if measured == len(labelled) else None)

    # Honest accuracy: hold out a whole physical item at a time, not one photo. Several photos of
    # the same label would otherwise sit on both sides of the split and flatter the result.
    items = np.array([f"{s.get('serial')}|{s['truth']}" for s in labelled])
    folds = [items == item for item in dict.fromkeys(items)]
    out["items"] = len(folds)

    threshold_correct, weights_correct, image_correct = [], [], []
    for held in folds:
        keep = ~held
        if len(set(is_genuine[keep])) < 2:
            continue
        value, _ = _best_threshold(confidence[keep], is_genuine[keep])
        threshold_correct.extend(list((confidence[held] >= value) == is_genuine[held]))
        weights_model = _fit_weights(features[keep], is_genuine[keep])
        if weights_model is not None:
            weights_correct.extend(list((_weights_predict(weights_model, features[held]) >= 0.5) == is_genuine[held]))
        if image_features is not None:
            image_model = _fit_weights(image_features[keep], is_genuine[keep])
            if image_model is not None:
                image_correct.extend(list((_weights_predict(image_model, image_features[held]) >= 0.5) == is_genuine[held]))

    threshold_value, _ = _best_threshold(confidence, is_genuine)
    if not threshold_correct:
        # Every fold held out the only label of its kind, so nothing could be checked fairly.
        out["reason"] = (f"These scans cover {len(folds)} physical label(s). Scan at least two different originals and "
                         "two different counterfeits, so a rule can be checked on labels it wasn't fitted on.")
        return out
    options = [("threshold", float(np.mean(threshold_correct)))]
    if weights_correct:
        options.append(("weights", float(np.mean(weights_correct))))
    if image_correct:
        options.append(("image", float(np.mean(image_correct))))
    kind, accuracy = max(options, key=lambda option: option[1])
    out["options"] = {name: round(score, 3) for name, score in options}

    if kind == "image" and image_features is not None:
        model = _fit_weights(image_features, is_genuine)
        out.update({"kind": "image", **(model or {}), "calibrated_accuracy": round(accuracy, 3), "ready": True})
    elif kind == "weights":
        model = _fit_weights(features, is_genuine)
        out.update({"kind": "weights", **(model or {}), "calibrated_accuracy": round(accuracy, 3), "ready": True})
    else:
        out.update({"kind": "threshold", "threshold": round(threshold_value, 4),
                    "calibrated_accuracy": round(accuracy, 3), "ready": True})
    return out


def apply(model: dict, scores: dict, confidence: float, texture: Optional[dict] = None) -> dict:
    """What the calibrated rule would say about one scan. Used only in the calibration section."""
    if not model or not model.get("ready"):
        return {"verdict": None, "score": None, "using": "none"}
    features = np.array([[float((scores or {}).get(key) or 0.0) for key in SCORE_KEYS]], dtype=float)
    if model["kind"] == "image":
        if not has_texture({"texture": texture}):
            return {"verdict": None, "score": None, "using": "needs image measurements"}
        features = np.hstack([features, np.array([_texture({"texture": texture})], dtype=float)])
        probability = float(_weights_predict(model, features)[0])
        return {"verdict": "AUTHENTIC" if probability >= 0.5 else "COUNTERFEIT", "score": round(probability, 3), "using": "image detail"}
    if model["kind"] == "weights":
        probability = float(_weights_predict(model, features)[0])
        return {"verdict": "AUTHENTIC" if probability >= 0.5 else "COUNTERFEIT", "score": round(probability, 3), "using": "weights"}
    genuine = float(confidence or 0.0) >= model["threshold"]
    return {"verdict": "AUTHENTIC" if genuine else "COUNTERFEIT", "score": round(float(confidence or 0.0), 3), "using": "threshold"}


Truth = Literal["original", "counterfeit"]
