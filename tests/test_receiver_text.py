"""End-to-end examples of display values, independent of a specific receiver."""

import pytest

import receiver_text as rt
from receiver_text import format_title as display


def test_original_opt_in_and_ascii_default():
    title = "Mozart - Die Zauberflöte · Хроники Заводной Птицы · ассоциация / association"
    assert display(title, "unicode") == title
    assert display(title, "ascii") == "Khroniki Zavodnoy Ptitsy | Mozart - Die Zauberflote | association"
    assert display("Ещё один вальс · Ёлка", "ascii") == "Yolka | Yeshchyo odin vals"
    assert display("ЁЖ, ЩУКА, ЧАЙ, СЪЕЗД", "ascii") == "YOZH, SHCHUKA, CHAY, SYEZD"


def test_credit_survives_and_no_book_is_invented():
    credit = " · ассоциация / association · CC BY-SA 4.0: Жан Дюпон"
    assert display("Waltz" + credit, "ascii") == "Waltz | association | CC BY-SA 4.0: Zhan Dyupon"
    assert display("Ё" * 240 + " · Зима" + credit, "compact") == (
        "Zima | " + "YO" * 27 + "... | association | CC BY-SA 4.0: Zhan Dyupon"
    )
    assert display("Сон · Piano (1916)", "ascii", kids=True) == "Son | Piano (1916)"
    assert display("Patefona · Music Box 0+", "ascii", kids=True) == "Patefona | Music Box 0+"


def test_no_spurious_reordering_or_broken_framing():
    assert display("Waltz · Op. 5 · II", "ascii") == "Waltz | Op. 5 | II"
    assert display("Waltz · ", "ascii") == "Waltz"
    assert display("I'D BE A BUTTERFLY (1925)", "ascii") == "I'D BE A BUTTERFLY (1925)"
    result = display("  A\u200fB\x00\r\n   C';StreamUrl='f  ", "ascii")
    assert result == "AB C',StreamUrl='f"
    assert display("", "ascii") == ""
    with pytest.raises(ValueError):
        display("A", "bad")


def test_small_screen_and_no_glyphs():
    title = "A" * 250 + " · " + "Н" * 240
    out = display(title, "compact")
    assert len(out) == 64 and out.startswith("N") and "... | A" in out and out.endswith("...")
    assert display("\u200b", "ascii") == "Patefona"


def test_extended_tables_when_installed():
    if not rt.TABLES:
        pytest.skip("Optional receiver wheel absent")
    for text in ["Δοκιμή", "מוזיקה", "世界", "संगीत", "نغمة", "音楽"]:
        out = display(text, "ascii")
        assert out.isascii() and out != "Patefona" and "?" not in out


def test_stress_marks_and_credit_budget():
    assert display("Чайко́вский · Достоевский", "ascii") == "Dostoyevskiy | Chaykovskiy"
    title = "Ш" * 800 + " · Вальс · ассоциация / association · CC BY 4.0: Иванов"
    out = display(title, "ascii", max_bytes=80)
    assert len(out) <= 80 and out.startswith("Vals | SH") and out.endswith(" | CC BY 4.0: Ivanov")
    with pytest.raises(ValueError):
        display(title, "ascii", max_bytes=20)


def test_kids_credits_are_outside_compact_budget():
    track = "Nikolai Rimsky-Korsakov — The Lark (Pastorale Miniature)"
    out = display(track + " · A1 (piano) · CC BY-SA 3.0", "compact", kids=True)
    assert out == track.replace("—", "-") + " | A1 (piano) | CC BY-SA 3.0"
    out = display("А" * 140 + " · Ирина · CC BY 4.0", "compact", kids=True)
    assert out == "A" * 61 + "... | Irina | CC BY 4.0"
    # The original line may already contain its own performer.
    out = display("A" * 80 + " / Ana · CC BY 3.0", "compact", kids=True)
    assert out.endswith(" / Ana | CC BY 3.0")
