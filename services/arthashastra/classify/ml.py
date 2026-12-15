"""Layer 6: a model that learns from the labels the owner confirmed.

TF-IDF over character 3 to 5 grams of the normalised name, the short codes, the mode and the
size of the amount, then logistic regression. The model holds the merchants of one person, so it
is stored encrypted (plan M6 D3). Libraries load only when a model is trained or used.
"""

from __future__ import annotations

import io
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any

MIN_LABELS = 20
MIN_FOR_CROSS_CHECK = 50
CROSS_FOLDS = 5


@dataclass(frozen=True)
class Sample:
    name: str  # normalised counterparty name
    codes: tuple[str, ...]
    mode: str
    direction: str
    amount_paise: int
    category_key: str


def features(name: str, codes: Sequence[str], mode: str, direction: str, amount_paise: int) -> str:
    size = len(str(amount_paise // 100))  # 1 to 9 rupees: 1, up to 99: 2, and so on
    tokens = [
        f"M_{mode}",
        f"D_{direction}",
        f"A_{size}",
        *(f"C_{c.replace(' ', '_')}" for c in codes),
    ]
    return f"{name} {' '.join(tokens)}".upper()


@dataclass
class Trained:
    pipeline: Any
    accuracy: float  # cross checked when there are enough labels, else on the training data
    labels: int

    def predict(
        self, name: str, codes: Sequence[str], mode: str, direction: str, amount_paise: int
    ) -> tuple[str, float] | None:
        text = features(name, codes, mode, direction, amount_paise)
        probabilities = self.pipeline.predict_proba([text])[0]
        best = int(probabilities.argmax())
        return str(self.pipeline.classes_[best]), float(probabilities[best])


def _pipeline() -> Any:
    from sklearn.feature_extraction.text import TfidfVectorizer  # type: ignore[import-untyped]
    from sklearn.linear_model import LogisticRegression  # type: ignore[import-untyped]
    from sklearn.pipeline import make_pipeline  # type: ignore[import-untyped]

    return make_pipeline(
        TfidfVectorizer(analyzer="char_wb", ngram_range=(3, 5), lowercase=False),
        LogisticRegression(max_iter=1000, C=10.0),
    )


def train(samples: Sequence[Sample]) -> Trained | None:
    """None when there are too few labels or only one category."""
    texts = [features(s.name, s.codes, s.mode, s.direction, s.amount_paise) for s in samples]
    targets = [s.category_key for s in samples]
    if len(samples) < MIN_LABELS or len(set(targets)) < 2:
        return None
    pipeline = _pipeline()
    accuracy = _cross_checked(texts, targets)
    pipeline.fit(texts, targets)
    if accuracy is None:
        accuracy = float(pipeline.score(texts, targets))
    return Trained(pipeline, accuracy, len(samples))


def _cross_checked(texts: list[str], targets: list[str]) -> float | None:
    from collections import Counter

    from sklearn.model_selection import cross_val_score  # type: ignore[import-untyped]

    if len(texts) < MIN_FOR_CROSS_CHECK:
        return None
    folds = min(CROSS_FOLDS, min(Counter(targets).values()))
    if folds < 2:
        return None
    return float(cross_val_score(_pipeline(), texts, targets, cv=folds).mean())


def dump(model: Trained) -> bytes:
    import joblib  # type: ignore[import-untyped]

    out = io.BytesIO()
    joblib.dump((model.pipeline, model.accuracy, model.labels), out)
    return out.getvalue()


def load(blob: bytes) -> Trained:
    """Only for blobs this server wrote and sealed with AES-GCM: the seal is checked first, so
    the bytes cannot have been replaced."""
    import joblib

    pipeline, accuracy, labels = joblib.load(io.BytesIO(blob))  # nosec B301
    return Trained(pipeline, accuracy, labels)
