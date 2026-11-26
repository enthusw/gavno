import base64
import json
from pathlib import Path

out = Path("dist/server")
out.mkdir(parents=True, exist_ok=True)
assets = {"/": ["text/html; charset=utf-8", Path("index.html").read_text()],
          "/style.css": ["text/css", Path("style.css").read_text()],
          "/camera.jpg": ["image/jpeg", base64.b64encode(Path("assets/camera.jpg").read_bytes()).decode()]}
for name,mime in [("studio.html","text/html; charset=utf-8"),("studio.css","text/css"),("studio.js","text/javascript"),("support.js","text/javascript")]:
    assets["/"+name]=[mime,Path(name).read_text()]
assets["/interior.jpg"]=["image/jpeg",base64.b64encode(Path("assets/interior.jpg").read_bytes()).decode()]
assets["/portrait.jpg"]=["image/jpeg",base64.b64encode(Path("assets/portrait.jpg").read_bytes()).decode()]
for name in ["session.jpg","contact.jpg"]:
    assets["/"+name]=["image/jpeg",base64.b64encode((Path("assets")/name).read_bytes()).decode()]
(out / "index.js").write_text("const assets = " + json.dumps(assets) + ";\n" + Path("accounts.mjs").read_text() + "\n" + Path("worker.mjs").read_text())
