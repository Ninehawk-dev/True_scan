"""The coloured grids' payload: layout, Reed-Solomon, tag and keyed seed (profile NH-C1)."""
import random

import pytest

import matrix_code as mc
from matrix_core import BLUE, GREEN, RED, NH_C1, intersections

KEY = bytes(range(32))
OTHER_KEY = bytes(range(1, 33))


def lookup(version):
    return KEY if version == 1 else None


def test_reed_solomon_matches_the_qr_code_specification_example():
    # QR "HELLO WORLD" 1-M: 16 data codewords and their 10 published error-correction codewords.
    data = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17]
    assert mc.rs_encode(data, 10)[16:] == [196, 35, 39, 119, 235, 215, 231, 226, 93, 23]


def test_reed_solomon_repairs_everything_within_its_limit():
    rnd = random.Random(7)
    for _ in range(1500):
        data = [rnd.randrange(256) for _ in range(mc.DATA_BYTES)]
        good = mc.rs_encode(data, mc.PARITY_BYTES)
        missing = rnd.randrange(0, mc.PARITY_BYTES + 1)
        wrong = rnd.randrange(0, (mc.PARITY_BYTES - missing) // 2 + 1)
        spots = rnd.sample(range(mc.TOTAL_BYTES), missing + wrong)
        bad = list(good)
        for p in spots:
            bad[p] ^= rnd.randrange(1, 256)
        fixed, _ = mc.rs_decode(bad, mc.PARITY_BYTES, spots[:missing])
        assert fixed == good


def test_reed_solomon_refuses_rather_than_guessing_past_its_limit():
    good = mc.rs_encode(list(range(7)), mc.PARITY_BYTES)
    with pytest.raises(mc.MatrixReadError):
        mc.rs_decode(good, mc.PARITY_BYTES, list(range(24)))     # more missing bytes than parity
    rnd = random.Random(3)
    wrong_answers = 0
    for _ in range(300):
        bad = list(good)
        for p in rnd.sample(range(30), 16):                     # 16 wrong bytes, far past 11
            bad[p] ^= rnd.randrange(1, 256)
        try:
            fixed, _ = mc.rs_decode(bad, mc.PARITY_BYTES)
            wrong_answers += fixed != good
        except mc.MatrixReadError:
            pass
    assert wrong_answers <= 3          # a miscorrection is possible in principle; the tag catches it


def test_every_byte_has_its_own_six_cells_and_most_misreads_are_spotted():
    spelled = {tuple(mc._byte_to_trits(b)) for b in range(256)}
    assert len(spelled) == 256
    assert all(mc._trits_to_byte(list(t)) == b for b, t in ((b, mc._byte_to_trits(b)) for b in range(256)))
    # Change one cell of a byte: most of the time the six cells no longer spell any byte.
    spotted = total = 0
    for b in range(256):
        trits = mc._byte_to_trits(b)
        for k in range(6):
            for other in (RED, GREEN, BLUE):
                if other != trits[k]:
                    t = list(trits)
                    t[k] = other
                    total += 1
                    spotted += mc._trits_to_byte(t) is None
    assert spotted / total > 0.5


def test_grid_layout():
    assert (mc.ROWS, mc.COLS) == (6, 16)
    assert len(mc.PILOTS) == 6 and sorted(mc.PILOTS.values()) == sorted([RED, RED, GREEN, GREEN, BLUE, BLUE])
    assert len(mc.DATA_CELLS) == 90 and not set(mc.DATA_CELLS) & set(mc.PILOTS)
    m1, m2 = mc.encode_grids(42, 1, KEY)
    for grid in (m1, m2):
        assert len(grid) == 6 and all(len(row) == 16 for row in grid)
        assert all(cell in (RED, GREEN, BLUE) for row in grid for cell in row)
        assert all(grid[r][c] == colour for (r, c), colour in mc.PILOTS.items())


def test_colours_are_spread_evenly_across_labels():
    counts = {RED: 0, GREEN: 0, BLUE: 0}
    for label in range(200):
        for grid in mc.encode_grids(label * 7919, 1, KEY):
            for r, c in mc.DATA_CELLS:
                counts[grid[r][c]] += 1
    total = sum(counts.values())
    assert all(0.28 < n / total < 0.39 for n in counts.values())


def test_round_trip_and_the_label_id_is_what_was_issued():
    rnd = random.Random(11)
    for _ in range(50):
        label = rnd.randrange(mc.LABEL_ID_LIMIT)
        m1, m2 = mc.encode_grids(label, 1, KEY)
        got = mc.decode_grids(m1, m2, lookup)
        assert (got.label_id, got.key_version, got.corrected, got.cells_wrong) == (label, 1, 0, 0)
        assert [list(r) for r in got.m1] == m1 and [list(r) for r in got.m2] == m2


def test_misread_and_unreadable_cells_are_put_right():
    label = 987654321
    m1, m2 = mc.encode_grids(label, 1, KEY)
    rnd = random.Random(5)
    cells = [(g, r, c) for g in (0, 1) for r, c in mc.DATA_CELLS]
    bad1, bad2 = [list(r) for r in m1], [list(r) for r in m2]
    picked = rnd.sample(cells, 18)
    for g, r, c in picked[:9]:                     # 9 wrong colours (5% of the data cells)
        grid = (bad1, bad2)[g]
        grid[r][c] = rnd.choice([v for v in (RED, GREEN, BLUE) if v != grid[r][c]])
    for g, r, c in picked[9:]:                     # and 9 cells nobody could read
        (bad1, bad2)[g][r][c] = None
    got = mc.decode_grids(bad1, bad2, lookup)
    assert got.label_id == label and got.corrected > 0
    assert [list(r) for r in got.m1] == m1 and [list(r) for r in got.m2] == m2


def test_weak_cells_help_when_marked():
    label = 5555
    m1, m2 = mc.encode_grids(label, 1, KEY)
    bad1 = [list(r) for r in m1]
    weak = set()
    # Wrong cells in 14 different bytes: 14 errors is past 11, but marked weak they become erasures.
    for byte in range(14):
        r, c = mc.DATA_CELLS[byte * 6]
        bad1[r][c] = RED if bad1[r][c] != RED else BLUE
        weak.add((0, r, c))
    try:
        # Without the marks the read fails (or the tag catches a miscorrection); never another label.
        assert mc.decode_grids(bad1, m2, lookup).label_id == label
    except mc.MatrixReadError:
        pass
    assert mc.decode_grids(bad1, m2, lookup, weak=weak).label_id == label


def test_unreadable_cells_are_never_taken_as_green():
    m1, m2 = mc.encode_grids(1, 1, KEY)
    all_none = [[None] * 16 for _ in range(6)]
    with pytest.raises(mc.MatrixReadError) as exc:
        mc.decode_grids(all_none, all_none, lookup)
    assert exc.value.reason == "uncorrectable"
    # Booleans are not colours: a whole grid of them is 15 missing bytes, which the other grid's
    # parity can still fill (15 <= 23). It is filled from the code, never read as colours.
    got = mc.decode_grids([[True] * 16] * 6, m2, lookup)
    assert got.label_id == 1 and got.erasures == 15 and [list(r) for r in got.m1] == m1


def test_wrong_key_unknown_key_and_shape_errors():
    m1, m2 = mc.encode_grids(77, 1, KEY)
    with pytest.raises(mc.MatrixReadError) as exc:
        mc.decode_grids(m1, m2, lambda v: OTHER_KEY)
    assert exc.value.reason == "bad_tag"
    with pytest.raises(mc.MatrixReadError) as exc:
        mc.decode_grids(m1, m2, lambda v: None)
    assert exc.value.reason == "unknown_key"
    m3, m4 = mc.encode_grids(77, 2, KEY)
    with pytest.raises(mc.MatrixReadError) as exc:
        mc.decode_grids(m3, m4, lookup)                    # key version 2 is not configured
    assert exc.value.reason == "unknown_key"
    with pytest.raises(mc.MatrixReadError):
        mc.decode_grids(m1[:5], m2, lookup)


@pytest.mark.parametrize("label, version", [(-1, 1), (2 ** 31, 1), (True, 1), (1, 0), (1, 16)])
def test_bad_issue_requests_are_refused(label, version):
    with pytest.raises(ValueError):
        mc.encode_grids(label, version, KEY)


def test_short_keys_are_refused():
    with pytest.raises(ValueError):
        mc.encode_grids(1, 1, b"short")


def test_seed_is_keyed_and_comes_from_the_corrected_grids():
    m1, m2 = mc.encode_grids(31337, 1, KEY)
    seed = mc.matrix_seed(m1, m2, KEY)
    assert len(seed) == 32 and seed != mc.matrix_seed(m1, m2, OTHER_KEY)
    bad1 = [list(r) for r in m1]
    r, c = mc.DATA_CELLS[0]
    bad1[r][c] = RED if bad1[r][c] != RED else GREEN
    got = mc.decode_grids(bad1, m2, lookup)
    assert mc.matrix_seed(got.m1, got.m2, KEY) == seed
    # Different labels, different seeds.
    assert mc.matrix_seed(*mc.encode_grids(31338, 1, KEY), KEY) != seed


def test_pattern_words_use_all_of_the_seed():
    seed = bytes(range(32))
    words = mc.pattern_words(seed)
    assert len(words) == 8 and b"".join(w.to_bytes(4, "big") for w in words) == seed
    with pytest.raises(ValueError):
        mc.pattern_words(seed[:31])


def test_points_are_the_guide_crossings_of_the_issued_grids():
    m1, m2 = mc.encode_grids(2024, 1, KEY)
    assert mc.points(m1, m2) == intersections(m1, m2, NH_C1)
    assert len(mc.points(m1, m2)) > 0


def test_module_uses_only_the_standard_library_and_the_core():
    import ast
    import sys
    tree = ast.parse(open(mc.__file__, encoding="utf-8").read())
    names = {a.name.split(".")[0] for n in ast.walk(tree) if isinstance(n, ast.Import) for a in n.names}
    names |= {n.module.split(".")[0] for n in ast.walk(tree) if isinstance(n, ast.ImportFrom) and n.module}
    assert names <= set(sys.stdlib_module_names) | {"matrix_core"}
