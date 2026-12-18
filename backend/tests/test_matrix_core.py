"""The matrix system core: crossings, the byte layout and the keyed seed.

Expected bytes are written out by hand here, not produced by the module, so a change to the layout
fails these tests instead of silently moving every seed.
"""
import hashlib
import hmac

import pytest

import matrix_core
from matrix_core import NH_B1, Profile, derive_seed, intersections, serialize, validate_grids

KEY = bytes(range(32))

# A worked binary example (NH-B1: depth1 0->1, 1->2; depth2 0->2, 1->1, so a crossing is where the cells differ).
M1 = [[0, 1], [1, 1]]
M2 = [[1, 0], [0, 0]]
POINTS = ((0, 0, 0, 1), (1, 0, 1, 2), (0, 1, 0, 2), (0, 1, 1, 2), (1, 1, 0, 2), (1, 1, 1, 2))
LAYOUT_HEX = ("4e482d4231" "020202"            # 'NH-B1', Y X Z
              "00010101" "01000000"            # M1 then M2, row by row
              "00000006"                       # six points
              "00000001" "01000102" "00010002" "00010102" "01010002" "01010102")

# The engineering guide's ternary test profile, used here only to prove the byte layout matches the guide.
NH_T1_FIXTURE = Profile(name="NH-T1", values=(-1, 0, 1), codes={-1: 0, 0: 1, 1: 2},
                        depth1={-1: 1, 0: 2, 1: 3}, depth2={-1: 3, 0: 1, 1: 2})


def test_worked_example_points_in_traversal_order():
    assert intersections(M1, M2) == POINTS


def test_worked_example_bytes():
    assert serialize(M1, M2) == bytes.fromhex(LAYOUT_HEX)


def test_seed_is_hmac_sha256_of_the_layout_under_the_key():
    expected = hmac.new(KEY, bytes.fromhex(LAYOUT_HEX), hashlib.sha256).digest()
    seed = derive_seed(M1, M2, KEY)
    assert seed == expected and len(seed) == 32


def test_layout_matches_the_engineering_guide_fixtures():
    # Test A: four points, and the guide's published SHA-256 of the 36 bytes.
    a1, a2 = [[-1, 1], [0, -1]], [[0, -1], [1, 1]]
    assert intersections(a1, a2, NH_T1_FIXTURE) == ((0, 0, 0, 1), (1, 0, 1, 3), (0, 1, 0, 2), (0, 1, 1, 2))
    data = serialize(a1, a2, NH_T1_FIXTURE)
    assert data == bytes.fromhex("4e482d5431020202" "0002010001000202" "00000004"
                                 "00000001010001030001000200010102")
    assert hashlib.sha256(data).hexdigest() == "bea1f1bc81e1fddd14e1d434fe01491c94cd0c857c7596a18094fd24babcaf82"
    # Test B: a cell with no crossing still changes the seed, because every grid value is hashed.
    b1 = [[-1, 1], [0, 1]]
    assert intersections(b1, a2, NH_T1_FIXTURE) == intersections(a1, a2, NH_T1_FIXTURE)
    assert hashlib.sha256(serialize(b1, a2, NH_T1_FIXTURE)).hexdigest() == \
        "738f0e4c9c056e860234dd19cf0c8d205533ac733509eac5ee585e0eccf1ff7f"


def test_colour_profile_uses_the_guide_tables_under_its_own_name():
    # NH-C1 crosses exactly where the guide's NH-T1 does; only the name in the bytes differs.
    a1, a2 = [[-1, 1], [0, -1]], [[0, -1], [1, 1]]
    assert intersections(a1, a2, matrix_core.NH_C1) == intersections(a1, a2, NH_T1_FIXTURE)
    assert serialize(a1, a2, matrix_core.NH_C1) == b"NH-C1" + serialize(a1, a2, NH_T1_FIXTURE)[5:]
    # Red on the top wall meets green on the right wall (both depth 1); two reds never meet.
    assert intersections([[matrix_core.RED]], [[matrix_core.GREEN]], matrix_core.NH_C1) == ((0, 0, 0, 1),)
    assert intersections([[matrix_core.RED]], [[matrix_core.RED]], matrix_core.NH_C1) == ()
    seed = derive_seed(a1, a2, KEY, matrix_core.NH_C1)
    assert seed == hmac.new(KEY, serialize(a1, a2, matrix_core.NH_C1), hashlib.sha256).digest()


def test_same_points_but_different_grids_give_different_seeds():
    # Dark meets dark and light meets light: neither pair crosses, so both have no points.
    dark, light = ([[1, 1]], [[1, 1]]), ([[0, 0]], [[0, 0]])
    assert intersections(*dark) == intersections(*light) == ()
    # Hashing only the points would make these equal; every grid value is hashed, so they differ.
    assert derive_seed(*dark, KEY) != derive_seed(*light, KEY)


def test_rows_never_cross_each_other():
    # Row 0: light/light, row 1: dark/dark. Comparing across rows would find light-vs-dark crossings.
    assert intersections([[0], [1]], [[0], [1]]) == ()


def test_one_cell_can_cross_many_and_widths_may_differ():
    assert intersections([[0]], [[1, 1, 1]]) == ((0, 0, 0, 1), (0, 0, 1, 1), (0, 0, 2, 1))
    assert intersections([[1, 1, 1]], [[0]]) == ((0, 0, 0, 2), (1, 0, 0, 2), (2, 0, 0, 2))


def test_no_points_still_writes_a_zero_count():
    assert serialize([[1]], [[1]]) == bytes.fromhex("4e482d4231" "010101" "01" "01" "00000000")


def test_different_keys_give_different_seeds_and_the_same_key_repeats():
    assert derive_seed(M1, M2, KEY) == derive_seed([row[:] for row in M1], [row[:] for row in M2], KEY)
    assert derive_seed(M1, M2, KEY) != derive_seed(M1, M2, bytes(32))


@pytest.mark.parametrize("key", [b"", b"short", "a text key of plenty length", None])
def test_weak_or_missing_keys_are_refused(key):
    with pytest.raises(ValueError):
        derive_seed(M1, M2, key)


@pytest.mark.parametrize("m1, m2", [
    ([], [[0]]),                         # empty grid
    ([[]], [[0]]),                       # empty row
    ([[0, 1], [0]], [[0], [0]]),         # ragged
    ([[1], [0]], [[0]]),                 # unequal row counts
    ([[True]], [[0]]),                   # booleans are not cells
    ([[1.0]], [[0]]),                    # floats are not cells
    ([[None]], [[0]]),                   # an unreadable cell is never read as 0
    ([[2]], [[0]]),                      # not a binary value
    ([[-1]], [[0]]),                     # a ternary value under the binary profile
    ("01", [[0]]),                       # text is not a grid
    ([[0]], ["01"]),                     # text is not a row
])
def test_bad_grids_are_refused(m1, m2):
    with pytest.raises(ValueError):
        validate_grids(m1, m2)
    with pytest.raises(ValueError):
        derive_seed(m1, m2, KEY)


def test_size_limits_are_checked_before_any_points_are_built():
    with pytest.raises(ValueError):
        validate_grids([[0] * 256], [[0]])                       # a dimension over 255
    with pytest.raises(ValueError):
        validate_grids([[0] * 255] * 16, [[1] * 255] * 16)       # 16 x 255 x 255 > 1,000,000 candidates


def test_a_data_matrix_sized_pair_is_within_limits_and_repeatable():
    # Two 8x18 grids, the size of the label's Data Matrix codes: 8 x 18 x 18 = 2,592 candidate crossings.
    top = [[(x * 7 + y * 3) % 2 for x in range(18)] for y in range(8)]
    right = [[(z * 5 + y) % 3 % 2 for z in range(18)] for y in range(8)]
    assert validate_grids(top, right) == (8, 18, 18)
    points = intersections(top, right)
    assert points == intersections(top, right)
    assert all(top[y][x] != right[y][z] for x, y, z, _ in points)        # NH-B1 crosses where cells differ
    expected = sum(1 for y in range(8) for x in range(18) for z in range(18) if top[y][x] != right[y][z])
    assert len(points) == expected
    assert len(serialize(top, right)) == 5 + 3 + 2 * 8 * 18 + 4 + 4 * len(points)


@pytest.mark.parametrize("kwargs", [
    dict(name="", values=(0, 1), codes={0: 0, 1: 1}, depth1={0: 1, 1: 2}, depth2={0: 2, 1: 1}),
    dict(name="X", values=(0, 1), codes={0: 0}, depth1={0: 1, 1: 2}, depth2={0: 2, 1: 1}),
    dict(name="X", values=(0, 1), codes={0: 0, 1: 0}, depth1={0: 1, 1: 2}, depth2={0: 2, 1: 1}),
    dict(name="X", values=(0, 1), codes={0: 0, 1: 1}, depth1={0: 1, 1: 256}, depth2={0: 2, 1: 1}),
    dict(name="X", values=(0, 0), codes={0: 0}, depth1={0: 1}, depth2={0: 2}),
    dict(name="Ä", values=(0, 1), codes={0: 0, 1: 1}, depth1={0: 1, 1: 2}, depth2={0: 2, 1: 1}),
])
def test_broken_profiles_are_refused(kwargs):
    with pytest.raises(ValueError):
        Profile(**kwargs)


def test_module_uses_only_the_standard_library():
    import ast
    import sys
    tree = ast.parse(open(matrix_core.__file__, encoding="utf-8").read())
    names = {a.name.split(".")[0] for n in ast.walk(tree) if isinstance(n, ast.Import) for a in n.names}
    names |= {n.module.split(".")[0] for n in ast.walk(tree) if isinstance(n, ast.ImportFrom) and n.module}
    assert names <= set(sys.stdlib_module_names)
