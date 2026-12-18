"""The pattern generator takes a colour-matrix label's 32-byte seed, and classic labels draw exactly as before."""
import hashlib

import pytest

import cdp_engine
import matrix_code

# Hashes of regenerate_reference() taken before the generator learned the second kind of seed.
# If any of these move, every classic label already printed would stop matching its pattern.
LEGACY = {
    0: "8bea36a1ef2bef735bfdc9a2bf7eea47fc1186348d4b79b3c523658934a35217",
    920789066: "ccb0371bc5d395c16302cbe54c4ef6098f314bb184b119fa96357c4083a2d219",
    2 ** 31 - 1: "e392f0ff98444eea1ff7b147201f8da6958a9973bdba7262be0cbb68044baf9f",
}


def _digest(seed, **kwargs):
    rgb, _ = cdp_engine.regenerate_reference(seed, **kwargs)
    return hashlib.sha256(rgb.tobytes()).hexdigest()


@pytest.mark.parametrize("seed, expected", sorted(LEGACY.items()))
def test_classic_patterns_are_unchanged(seed, expected):
    assert _digest(seed) == expected


def test_classic_pattern_with_other_settings_is_unchanged():
    assert _digest(12345, block_size=8, pattern_size=256) == \
        "bdc70ccc5121b1d43faeb924d4214a8354af6afc538f75236a11125c44b579dc"


def test_matrix_seed_draws_a_repeatable_pattern_that_uses_every_word():
    words = matrix_code.pattern_words(bytes(range(32)))
    first = _digest(words, pattern_size=128)
    assert first == _digest(words, pattern_size=128)
    for i in range(8):
        changed = list(words)
        changed[i] ^= 1
        assert _digest(tuple(changed), pattern_size=128) != first


def test_generate_pattern_matches_regenerate_reference_for_a_matrix_seed(tmp_path):
    import cv2
    words = matrix_code.pattern_words(hashlib.sha256(b"x").digest())
    result = cdp_engine.generate_pattern(str(tmp_path), seed=words, pattern_size=128)
    saved = cv2.cvtColor(cv2.imread(result["filepath"]), cv2.COLOR_BGR2RGB)
    rgb, _ = cdp_engine.regenerate_reference(words, pattern_size=128)
    assert (saved == rgb).all()


@pytest.mark.parametrize("bad", [(1, 2, 3), tuple(range(7)) + (2 ** 32,), tuple(range(7)) + (-1,)])
def test_malformed_matrix_seeds_are_refused(bad):
    with pytest.raises(ValueError):
        cdp_engine.regenerate_reference(bad, pattern_size=64)
