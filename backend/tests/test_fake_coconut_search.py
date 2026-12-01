"""The fake COCONUT's search (tests/fake_coconut/server.py): the DOI tag search and, for the
"In COCONUT?" check (curator test 2026-11-30), the InChIKey search: the known key finds one
compound, its first block finds the same one (skeleton), any other key nothing."""

from tests.fake_coconut.server import SEARCH_DOI, SEARCH_INCHIKEY, SEARCH_ROWS, search_rows


def test_doi_search_finds_the_known_rows():
    assert len(search_rows({"type": "tags", "query": SEARCH_DOI})) == SEARCH_ROWS
    assert search_rows({"type": "tags", "query": "10.1/other"}) == []


def test_inchikey_search():
    assert search_rows({"type": "inchikey", "query": SEARCH_INCHIKEY}) == [
        {"identifier": "CNP0228556.0"}
    ]
    assert search_rows({"type": "inchikey", "query": SEARCH_INCHIKEY[:14]}) == [
        {"identifier": "CNP0228556.0"}
    ]
    assert search_rows({"type": "inchikey", "query": "AAAAAAAAAAAAAA-UHFFFAOYSA-N"}) == []
