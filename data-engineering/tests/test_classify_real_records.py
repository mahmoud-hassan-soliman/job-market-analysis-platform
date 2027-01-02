import pytest
from processing.load import connect
from processing.classify import classify

# The six records from the review. Checked against the real database; skipped where a record is not loaded (for example the 30-row demo).
EXPECT = {
    "j_48ef300fec4b6ee4": lambda r: r[1] == "non_tech",
    "j_0241368c54c322b6": lambda r: r[1] == "non_tech",
    "j_34e16e238af67217": lambda r: not (r[1] == "tech" and r[2] == "title"),   # decided by the duties, never by the title alone
    "j_e5ce70d55eadde19": lambda r: r[1] == "tech",
    "j_f72b68eca25f89f0": lambda r: r[1] == "tech",
    "j_ea6883cb3ab323be": lambda r: r[1] == "tech",
}


@pytest.mark.parametrize("job_id", sorted(EXPECT))
def test_real_record(job_id):
    try:
        conn = connect()
    except Exception as e:
        pytest.skip(f"database not available: {e}")
    cur = conn.cursor()
    cur.execute("SELECT title, description FROM jobs WHERE job_id = %s", (job_id,))
    row = cur.fetchone()
    conn.close()
    if row is None:
        pytest.skip("record not in this database")
    result = classify(*row)
    assert EXPECT[job_id](result), result
