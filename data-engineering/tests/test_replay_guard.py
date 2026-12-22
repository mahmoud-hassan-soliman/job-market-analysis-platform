from processing.load import raw_inventory, SOURCES


def test_inventory_empty(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    assert sum(n for _, n in raw_inventory()) == 0


def test_inventory_counts_files(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    folder = SOURCES[0][0]
    d = tmp_path / "data" / "raw" / folder
    d.mkdir(parents=True)
    (d / "a.json").write_text("[]")
    (d / "b.json").write_text("[]")
    assert dict(raw_inventory())[folder] == 2
