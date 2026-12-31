"""roseIMG reads clrCAT catalogs in place. Scratch data only."""
import importlib.util
import json
import os
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest import mock

SYS = Path(__file__).resolve().parents[1] / "prod" / "skb_sys"


def load(name, file):
    spec = importlib.util.spec_from_file_location(name, str(file))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


class ClrCatalogs(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.base = Path(self.tmp.name)
        self.root = self.base / "roms" / "cc.skb"
        self.root.mkdir(parents=True)
        self.clr = self.base / "roms" / "some-clr-folder"
        self.app = self.base / "app-data"
        env = {k: v for k, v in os.environ.items()
               if k not in ("CLR_DATA", "ROSEWOOD_APP_DATA_DIR", "MYPI_ROOT", "COLORPICK_DIR", "DECK_HOST_ROMS")}
        self.patch = mock.patch.dict(os.environ, env, clear=True)
        self.patch.start()
        self.mod = load("test_skb_clrcat", SYS / "clrcat.py")

    def tearDown(self):
        self.patch.stop()
        self.tmp.cleanup()

    def write(self, path, doc):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(doc), encoding="utf-8")

    def install(self):
        self.write(self.clr / "rom.manifest", {"sku": "cc.clr"})
        base = self.clr / "prod" / "clr_sys" / "vendor" / "colorpick" / "palettes"
        self.packs(base, "First")

    def packs(self, base, name):
        self.write(base / "index.json", {"palettes": [
            {"id": "a", "name": name, "file": "a.json"},
            {"id": "bad", "name": "Bad", "file": "../outside.json"}]})
        self.write(base / "a.json", {"schema": "dcc-colorpick-palette.v1", "id": "a", "name": name,
                                   "colors": [{"name": "Red", "hex": "#f00"},
                                              {"name": "Glass", "hex": "#11223344"},
                                              {"name": "Bad", "hex": "url(javascript:bad)"}]})

    def favs(self, hex_):
        return {"schema": "dcc-clr-favorites.v1", "sku": "CO.DCC-002-CLR",
                "colors": [{"name": "Mine", "hex": hex_}]}

    def test_missing_install_ignores_leftover_data(self):
        os.environ["ROSEWOOD_APP_DATA_DIR"] = str(self.app)
        self.write(self.app / "clrCAT" / "favorites.json", self.favs("#123456"))
        self.assertEqual(self.mod.catalogs(self.root), {"ok": True, "installed": False, "catalogs": []})

    def test_live_read_only_and_shared_palettes(self):
        self.install()
        legacy = self.clr / "prod" / "safe_box" / "favorites.json"
        hosted = self.app / "clrCAT" / "favorites.json"
        self.write(legacy, self.favs("#ABCDEF"))
        self.assertEqual(self.mod.catalogs(self.root)["catalogs"][0]["colors"][0]["hex"], "#abcdef")
        os.environ["ROSEWOOD_APP_DATA_DIR"] = str(self.app)
        self.assertEqual(self.mod.catalogs(self.root)["catalogs"][0]["colors"][0]["hex"], "#abcdef")
        self.assertFalse(self.app.exists())
        self.write(hosted, self.favs("#123456"))
        self.packs(self.base / ".mypi" / "libs" / "colorpick" / "palettes", "Shared")
        before = {p: p.read_bytes() for p in self.base.rglob("*") if p.is_file()}
        d = self.mod.catalogs(self.root)
        self.assertTrue(d["installed"])
        self.assertEqual([c["name"] for c in d["catalogs"]], ["Filed colors", "Shared"])
        self.assertEqual(d["catalogs"][0]["colors"][0]["hex"], "#123456")
        self.assertEqual([c["hex"] for c in d["catalogs"][1]["colors"]], ["#ff0000", "#11223344"])
        self.assertEqual(before, {p: p.read_bytes() for p in self.base.rglob("*") if p.is_file()})
        self.write(hosted, self.favs("#654321"))
        self.assertEqual(self.mod.catalogs(self.root)["catalogs"][0]["colors"][0]["hex"], "#654321")
        hosted.write_text("broken")
        d = self.mod.catalogs(self.root)
        self.assertIn("message", d)
        self.assertEqual(hosted.read_text(), "broken")
        self.assertEqual(d["catalogs"][1]["name"], "Shared")

    def test_linked_install(self):
        self.install()
        other = self.base / "linked"
        self.clr.rename(other)
        self.write(self.root.parent / "links.json", {"links": [{"path": str(other)}]})
        self.assertTrue(self.mod.catalogs(self.root)["installed"])

    def test_endpoint_refuses_other_sites(self):
        self.install()
        os.environ["SKB_DATA"] = str(self.base / "sketch")
        os.environ["SKB_EXPORTS"] = str(self.base / "exports")
        server = load("test_skb_clr_server", SYS / "server.py")
        server.ROOT = self.root
        server.Handler.log_message = lambda *a: None
        httpd = ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        t = threading.Thread(target=httpd.serve_forever, daemon=True)
        t.start()
        url = "http://127.0.0.1:%d/api/clrcat" % httpd.server_address[1]
        try:
            with urllib.request.urlopen(url) as r:
                self.assertTrue(json.load(r)["installed"])
            for headers in ({"Host": "example.com"}, {"Sec-Fetch-Site": "cross-site"},
                            {"Origin": "https://example.com"}):
                with self.assertRaises(urllib.error.HTTPError) as cm:
                    urllib.request.urlopen(urllib.request.Request(url, headers=headers))
                self.assertEqual(cm.exception.code, 403)
        finally:
            httpd.shutdown()
            httpd.server_close()


if __name__ == "__main__":
    unittest.main()
