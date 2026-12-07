"""Verify the deployed shell, cache migration, and local WebRTC race startup."""

import argparse
from playwright.sync_api import sync_playwright


START = """async mode => {
  const e = window.__kdcwEngine, config = e.loader.config;
  await e.startRace(config.tracks.find(track => track.id === 'port'),
    config.characters.find(driver => driver.edition === 'mk2'), mode, undefined, 1, 'normal');
  e.setPaused(true);
  return [e.karts.length, !!e.collision];
}"""


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dev", required=True)
    parser.add_argument("--preview", required=True)
    parser.add_argument("--browser")
    args = parser.parse_args()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=args.browser)
        context = browser.new_context(viewport={"width": 900, "height": 520})
        page = context.new_page()
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.route("**/__startup-fixture", lambda route: route.fulfill(content_type="text/html", body="<title>Old cache fixture</title>"))
        page.goto(f"{args.preview}/__startup-fixture")
        seed = ["kart-offline:shared:0123456789ab", "kart-offline:port:2223456789ab",
                "mole-kart-dual-111111111111", "kart-offline:keep", "mole-kart-unrelated", "unrelated-cache"]
        page.evaluate("""async keys => {
          for (const key of keys) {
            const cache = await caches.open(key);
            await cache.put(new URL('./fixture-data', location.href), new Response('fixture'));
          }
        }""", seed)
        page.goto(args.preview, wait_until="domcontentloaded")
        page.wait_for_function("window.__kdcwEngine?.loader?.config?.tracks?.length")
        page.wait_for_function("navigator.serviceWorker.controller !== null")
        assert page.locator("#btn-track-offline, #track-offline-status").count() == 0
        keys = page.evaluate("caches.keys()")
        assert not any(key in keys for key in seed[:3]), keys
        assert all(key in keys for key in seed[3:]), keys
        release = page.evaluate("fetch('./release-info.json').then(r=>r.json())")
        assert len(release["build"]) == 12 and len(release["layouts"]["port"]["reverse"]) == 10
        assert page.evaluate(START, "prop") == [6, True]
        tiers = page.evaluate("""() => {
          const e = window.__kdcwEngine, u = e.ultraRenderer;
          const draw = () => u.render(e.camera, e.karts, e.getLocalKart(), e.collision, e.graph);
          e.setQuality('ultra'); draw();
          if (!u.kartShadows.states.size) throw Error('Ultra shadows missing');
          return ['high', 'medium', 'low'].map(tier => {
            e.setQuality(tier); draw();
            if (u.kartShadows.states.size || e.renderer.shadowMap.enabled || !e.vfx.drawLegacyShadows) {
              throw Error('Incorrect shadow state in ' + tier);
            }
            return tier;
          });
        }""")
        assert tiers == ["high", "medium", "low"]
        assert page.evaluate(START, "timing") == [1, True]
        context.set_offline(True)
        page.reload(wait_until="domcontentloaded")
        page.wait_for_function("window.__kdcwEngine?.loader?.config?.tracks?.length")
        assert not errors, errors
        context.close()

        fresh = browser.new_context(service_workers="block")
        editor = fresh.new_page()
        editor.goto(f"{args.preview}/map-editor/", wait_until="domcontentloaded")
        editor.wait_for_function("document.querySelector('#status')?.dataset.error !== 'true' && document.querySelectorAll('select option').length > 8")
        editor.wait_for_function("!document.querySelector('#status')?.textContent?.includes('正在加载')")
        library = fresh.new_page()
        library.goto(f"{args.preview}/map-editor/models/", wait_until="domcontentloaded")
        library.wait_for_function("document.querySelector('#library-count')?.textContent?.trim().length > 0")
        fresh.close()

        peer = browser.new_context(service_workers="block", viewport={"width": 900, "height": 520})
        def client():
            tab = peer.new_page()
            def expose(route):
                response = route.fetch()
                route.fulfill(response=response, body=response.text().replace("ui.init();", "ui.init(); window.kartUi = ui;"))
            tab.route("**/src/main.ts*", expose)
            tab.goto(args.dev, wait_until="domcontentloaded")
            tab.wait_for_function("window.kartUi && window.__kdcwEngine?.loader?.config?.tracks?.length")
            return tab

        host, guest = client(), client()
        code = host.evaluate("""async () => {
          const e = window.__kdcwEngine, ui = window.kartUi, mp = ui.mp;
          const driver = e.loader.config.characters.find(c => c.edition === 'mk2');
          e.setQuality('low'); e.introMode = 'off'; ui.openLobby();
          mp.openPeerJsHost = async () => { throw Error('Use local WebRTC'); };
          return mp.createRoom('Host', driver.id, 'port', 'prop', false, 1, 'normal', driver.carId, { raceCapacity: 6 });
        }""")
        guest.evaluate("""async code => {
          const e = window.__kdcwEngine, ui = window.kartUi, mp = ui.mp;
          const driver = e.loader.config.characters.find(c => c.edition === 'mk2');
          e.setQuality('low'); e.introMode = 'off'; ui.openLobby();
          const join = mp.connectToHostAndJoin.bind(mp);
          mp.connectToHostAndJoin = (a,b,c,d) => join(a,b,c,d,true);
          await mp.joinRoom(code, 'Guest', driver.id, driver.carId);
          mp.updateLocalPlayer({ ready: true });
        }""", code)
        host.wait_for_function("kartUi.mp.lobbyState.players.length === 2 && kartUi.mp.lobbyState.players.every(p => p.ready)")
        host.evaluate("kartUi.startOnlineHostRaceFromLobby(kartUi.mp.lobbyState, 'port')")
        for tab in [host, guest]:
            tab.wait_for_function("window.__kdcwEngine.raceElapsed > .05", timeout=60000)
        browser.close()
    print("Startup: release shell, recognized cache migration, offline reload, direct editor/library, prop, timing and two WebRTC clients.")


if __name__ == "__main__":
    main()
