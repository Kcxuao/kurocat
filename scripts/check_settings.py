"""Check the settings page's control IDs, category links and valid dialog/form nesting."""
from collections import Counter
from html.parser import HTMLParser
from pathlib import Path


class SettingsPage(HTMLParser):
    def __init__(self):
        super().__init__()
        self.stack, self.ids, self.tabs, self.panels = [], [], {}, {}

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if "id" in attrs:
            self.ids.append(attrs["id"])
        if "data-tab" in attrs:
            self.tabs[attrs["data-tab"]] = attrs
        if "data-tab-panel" in attrs:
            self.panels[attrs["data-tab-panel"]] = attrs
        if tag == "form":
            assert "form" not in self.stack, "Nested forms break saving"
        if tag not in {"meta", "input", "link", "br", "hr", "img"}:
            self.stack.append(tag)

    def handle_endtag(self, tag):
        assert self.stack and self.stack[-1] == tag, (tag, self.stack)
        self.stack.pop()


root = Path(__file__).resolve().parents[1]
page = SettingsPage()
page.feed((root / "menu.html").read_text(encoding="utf-8"))
assert not page.stack
assert all(count == 1 for count in Counter(page.ids).values()), "Duplicate control IDs"
assert set(page.tabs) == set(page.panels)
assert len(page.tabs) == 7
for name, tab in page.tabs.items():
    panel = page.panels[name]
    assert tab["aria-controls"] == panel["id"]
    assert panel["aria-labelledby"] == tab["id"]
for control in {"config-preview", "webdav-upload-confirm", "settings", "mood-feature", "shortcut-tab-panel", "codex-work-settings", "btn-feeding-menu"}:
    assert control in page.ids, f"Missing settings control: {control}"
print("Settings structure and accessibility links passed")
