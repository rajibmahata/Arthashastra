"""Layer 6: a model that learns from the labels the owner confirmed.

TF-IDF over character 3 to 5 grams of the normalised name, the short codes, the mode and the
size of the amount, joined with TF-IDF over whole words and word pairs (so "KIRANA" or
"MEDICALS" carries over to a shop never seen before), then logistic regression with balanced
classes. The model holds the merchants of one person, so it
is stored encrypted (plan M6 D3). Libraries load only when a model is trained or used.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any

MIN_LABELS = 20
MIN_FOR_CROSS_CHECK = 50
CROSS_FOLDS = 5
# The weights go to the phone as JSON, so the vocabulary is capped.
MAX_FEATURES = 8000
# Whole words of the model text: names, and the M_, D_, A_, C_ tokens of features().
WORD_PATTERN = r"[A-Z0-9_]+"


@dataclass(frozen=True)
class Sample:
    name: str  # normalised counterparty name
    codes: tuple[str, ...]
    mode: str
    direction: str
    amount_paise: int
    category_key: str


def amount_bucket(amount_paise: int) -> int:
    """Digits of the rupee amount: 1 to 9 rupees is 1, up to 99 is 2, and so on."""
    return len(str(amount_paise // 100))


def features(name: str, codes: Sequence[str], mode: str, direction: str, amount_paise: int) -> str:
    return features_for_bucket(name, codes, mode, direction, amount_bucket(amount_paise))


def features_for_bucket(
    name: str, codes: Sequence[str], mode: str, direction: str, size: int
) -> str:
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
    from sklearn.pipeline import make_pipeline, make_union  # type: ignore[import-untyped]

    return make_pipeline(
        make_union(
            TfidfVectorizer(
                analyzer="char_wb", ngram_range=(3, 5), lowercase=False, max_features=MAX_FEATURES
            ),
            TfidfVectorizer(
                analyzer="word", ngram_range=(1, 2), lowercase=False, token_pattern=WORD_PATTERN
            ),
        ),
        LogisticRegression(max_iter=2000, C=100.0, class_weight="balanced"),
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


def export_weights(model: Trained) -> dict[str, Any]:
    """The model as plain JSON for the device (docs/12): the TF-IDF vocabularies and idf values
    (characters, then words), then the linear layer over both. The device repeats the same
    arithmetic (packages/core/src/ml). Version 2; a version 1 file has no word part."""
    union, classifier = model.pipeline.steps[0][1], model.pipeline.steps[-1][1]
    chars, words = (t for _, t in union.transformer_list)
    return {
        "version": 2,
        "analyzer": "char_wb",
        "ngram_range": [3, 5],
        "vocab": {term: int(i) for term, i in chars.vocabulary_.items()},
        "idf": [float(x) for x in chars.idf_],
        "word_ngram_range": [1, 2],
        "word_vocab": {term: int(i) for term, i in words.vocabulary_.items()},
        "word_idf": [float(x) for x in words.idf_],
        "classes": [str(c) for c in classifier.classes_],
        # two classes: one row, a sigmoid; more: one row each, a softmax.
        # Each row: the character columns first, then the word columns.
        "coef": [[float(x) for x in row] for row in classifier.coef_],
        "intercept": [float(x) for x in classifier.intercept_],
        "eval_accuracy": model.accuracy,
        "labels": model.labels,
    }
