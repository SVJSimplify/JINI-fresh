"""Parts that need no Windows: python -m unittest discover tests"""

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parents[1]))
from freefall_control.control import Control
from freefall_control.inputs import parse_keys
from freefall_control.media import changed
from freefall_control.reader import Item, Problem, tidy
from freefall_control.win32 import Win, match


def items():
    return [Item(1, "button", "Play"), Item(2, "button", "Playlist"), Item(3, "field", "Search", "lofi"), Item(0, "text", "Now playing"), Item(4, "field", "PIN", secret=True)]


class Unpacking(unittest.TestCase):
    def test_unpacks_and_stays_in_its_folder(self):
        import io, tarfile, tempfile
        from freefall_control.unpack import unpack

        with tempfile.TemporaryDirectory() as d:
            f = Path(d) / "a.tar.bz2"
            with tarfile.open(f, "w:bz2") as t:
                for name in ("m/one.txt", "m/two.txt"):
                    i = tarfile.TarInfo(name)
                    i.size = 5
                    t.addfile(i, io.BytesIO(b"hello"))
            unpack(str(f), str(Path(d) / "out"))
            self.assertEqual((Path(d) / "out/m/two.txt").read_text(), "hello")
            with tarfile.open(f, "w:bz2") as t:
                i = tarfile.TarInfo("../bad.txt")
                i.size = 5
                t.addfile(i, io.BytesIO(b"hello"))
            with self.assertRaises(tarfile.TarError):
                unpack(str(f), str(Path(d) / "out"))
            self.assertFalse((Path(d) / "bad.txt").exists())


class Keys(unittest.TestCase):
    def test_words_people_use(self):
        self.assertEqual(parse_keys("Ctrl+Shift+T"), ["ctrl", "shift", "t"])
        self.assertEqual(parse_keys("return"), ["enter"])
        self.assertEqual(parse_keys("{ENTER}"), ["enter"])
        self.assertEqual(parse_keys("ctrl++"), ["ctrl", "="])

    def test_refuses_words_and_nonsense(self):
        for bad in ("hello", "a+b", "ctrl+banana", ""):
            with self.assertRaises(ValueError):
                parse_keys(bad)


class Finding(unittest.TestCase):
    def test_pick(self):
        self.assertEqual(Control._pick(items(), 2).name, "Playlist")
        self.assertEqual(Control._pick(items(), "[1]").name, "Play")
        self.assertEqual(Control._pick(items(), "play").n, 1)  # the exact name wins over a longer one
        with self.assertRaises(Problem):
            Control._pick(items(), "pla")  # two different buttons
        with self.assertRaises(Problem):
            Control._pick(items(), "Stop")

    def test_match_prefers_name_then_title(self):
        w = [Win(1, 10, "chrome", "Google Chrome", "Notepad tips - Google Chrome", False), Win(2, 20, "notepad", "Notepad", "a.txt - Notepad", False), Win(3, 20, "notepad", "Notepad", "Save As", False)]
        self.assertEqual([x.hwnd for x in match(w, "notepad")], [2, 3])
        self.assertEqual([x.hwnd for x in match(w, "Notepad.exe")], [2, 3])
        self.assertEqual(match(w, "chrome")[0].pid, 10)
        self.assertEqual(match(w, "tips")[0].pid, 10)
        self.assertEqual(match(w, "spotify"), [])


    def test_numbers_stay(self):
        old, new = [Item(5, "item", "Song", hwnd=1), Item(6, "item", "Song", hwnd=1), Item(7, "button", "Go", hwnd=1)], [Item(20, "item", "Song", hwnd=1), Item(21, "item", "Song", hwnd=1), Item(7, "button", "Go", hwnd=1), Item(22, "item", "New", hwnd=1)]
        Control._keep_numbers(old, new)
        self.assertEqual([i.n for i in new], [5, 6, 7, 22])


class Text(unittest.TestCase):
    def test_line(self):
        self.assertEqual(items()[2].line(), '[3] field "Search" = "lofi"')
        self.assertEqual(Item(7, "checkbox", "Shuffle", flags=["on"]).line(), '[7] checkbox "Shuffle" (on)')
        self.assertEqual(tidy("\ue102  Play\n now\u200e"), "Play now")

    def test_plan_refuses_before_doing_anything(self):
        c = Control.__new__(Control)
        for bad in ([{"do": "fly"}], [{"do": "click"}], [{"do": "type", "on": 4, "text": "1234"}], [{"do": "click", "on": 1}, {"do": "keys", "keys": "hello"}], [{"do": "type", "on": 3}]):
            with self.assertRaises(Problem) as e:
                c._plan(bad, items())
            self.assertIn("Nothing was done", str(e.exception))


class Media(unittest.TestCase):
    def test_only_news_is_told(self):
        a = dict(app="x", title="Song", state="playing", at=10.0, speed=1.0, art="")
        self.assertFalse(changed([a], [a | dict(at=15.2)], 5))  # it simply went on
        self.assertTrue(changed([a], [a | dict(at=80.0)], 5))  # somebody jumped
        self.assertTrue(changed([a], [a | dict(state="paused", at=15.0)], 5))
        self.assertTrue(changed([a], [a | dict(art="data:x", at=15.0)], 5))  # the picture came later
        self.assertTrue(changed([a], [], 1))
        p = a | dict(state="paused")
        self.assertFalse(changed([p], [p], 600))


if __name__ == "__main__":
    unittest.main()
