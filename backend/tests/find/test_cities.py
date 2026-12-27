from app.domains.find.service.cities import city_key, distances_from


def test_city_key_strips_suffixes() -> None:
    assert city_key(None) is None
    assert city_key("") is None
    assert city_key("  ") is None
    assert city_key("Palo Alto") == "palo alto"
    assert city_key("palo alto, CA") == "palo alto"
    assert city_key("Palo  Alto,  California, USA") == "palo alto"
    assert city_key("SF") == "sf"
    assert city_key("sf, ca, us") == "sf"
    assert city_key("Napa, calif.") == "napa"
    assert city_key("Los Altos Hills, United States") == "los altos hills"
    assert city_key("Reno, NV") == "reno, nv"
    assert city_key("  daly   city , ca ") == "daly city"


def test_distances_from_empty() -> None:
    assert distances_from(None) == {"keys": [], "miles": []}
    assert distances_from("") == {"keys": [], "miles": []}
    assert distances_from("reno") == {"keys": [], "miles": []}


def test_distances_from_palo_alto() -> None:
    result = distances_from("palo alto")
    assert len(result["keys"]) == 95
    assert len(result["miles"]) == 95
    assert result["miles"][0] == 27.53812980265634
    assert result["miles"][1] == 27.53812980265634
    assert result["keys"][0] == "san francisco"


def test_distances_from_fremont_knows_its_districts() -> None:
    result = distances_from("fremont")
    assert result["miles"][result["keys"].index("mission hills")] == 3.175928781464548
    assert result["miles"][result["keys"].index("central park")] == 1.2933400929073664


def test_distances_from_fremont_zero() -> None:
    result = distances_from("fremont")
    assert result["miles"][result["keys"].index("fremont")] == 0
