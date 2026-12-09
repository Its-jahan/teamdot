# dmgbuild settings: the Mac installer window — teamdot.app on the left, an Applications shortcut on the right,
# and a background that says "Drag teamdot into Applications". Used by .github/workflows/release.yml:
#   dmgbuild -s build/dmg_settings.py -D app=dist/teamdot-darwin-arm64/teamdot.app "teamdot" teamdot-mac-arm64.dmg
import os.path

app = defines.get("app")  # noqa: F821 (dmgbuild provides `defines`)
appname = os.path.basename(app)

format = "UDZO"
filesystem = "HFS+"
files = [app]
symlinks = {"Applications": "/Applications"}
icon = os.path.join("build", "icon.icns")
# the workflow passes a TIFF made from dmg-background.png + @2x, so it's sharp on Retina screens
background = defines.get("background", os.path.join("build", "dmg-background.png"))  # noqa: F821

show_status_bar = False
show_tab_view = False
show_toolbar = False
show_pathbar = False
show_sidebar = False
default_view = "icon-view"
window_rect = ((200, 140), (660, 420))
icon_size = 112
text_size = 13
include_icon_view_settings = True
icon_locations = {appname: (180, 200), "Applications": (480, 200)}
