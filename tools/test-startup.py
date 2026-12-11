# nk-ref: NyxKy
"""Verify the deployed shell, cache migration, and local WebRTC race startup."""

import argparse
import os
from pathlib import Path
from playwright.sync_api import expect, sync_playwright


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
        lb_preview = page.evaluate("""async () => {
          const r = await fetch('./api/leaderboard?track=port&dir=forward&mirror=0&laps=3&period=all');
          return { status: r.status, ct: r.headers.get('content-type') || '', body: await r.json() };
        }""")
        assert lb_preview["status"] == 200 and "application/json" in lb_preview["ct"], lb_preview
        assert lb_preview["body"]["configured"] is False and lb_preview["body"]["status"] == "unconfigured", lb_preview
        # Old stable URLs can still be cached when a new page starts under an older worker.
        # Seed those URLs in an active cache to ensure the runtime resolves versioned data instead.
        cache_upgrade = page.evaluate(r"""async build => {
          const cache = await caches.open('mole-kart-dual-' + build);
          const directory = 'assets/tracks/sky/';
          const oldPaths = ['assets/data/game_config.json?v=18', directory + 'sky-forward-layout.json?layout=3'];
          await Promise.all(oldPaths.map(path => cache.put(new URL(path, location.href), new Response('{}'))));
          const loader = window.__kdcwEngine.loader;
          const configFiles = (await cache.keys()).map(request => request.url);
          const approved = await loader.getApprovedTrackLayout('sky', false);
          return {
            versionedConfig: configFiles.some(url => /game_config\.json\?v=[0-9a-f]{12}$/.test(url)),
            boxes: approved?.parts.filter(part => part.kind === 'item').length,
          };
        }""", release["build"])
        assert cache_upgrade == {"versionedConfig": True, "boxes": 16}, cache_upgrade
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

        # Seed >480 dummy runtime entries and trigger real SW pruning; verify CORE_ASSETS + BUILD_ASSETS survive
        prune_check = page.evaluate("""async () => {
          const swText = await fetch('./sw.js', { cache: 'no-store' }).then(r => r.text());
          const verMatch = /const CACHE_VERSION = '([^']+)'/.exec(swText);
          const buildMatch = /const BUILD_ASSETS = (\\[[^\\]]*\\])/.exec(swText);
          const coreMatch = /const CORE_ASSETS = (\\[[\\s\\S]*?\\]);/.exec(swText);
          const cacheName = verMatch[1];
          const buildAssets = JSON.parse(buildMatch[1]);
          const coreAssets = Function('return ' + coreMatch[1])();
          const cache = await caches.open(cacheName);
          await cache.delete(new URL('./assets/ui/metal-v1/app-180.png', location.href).toString());
          for (let i = 0; i < 520; i++) {
            await cache.put(
              new URL('./assets/dummy-runtime-' + i + '.bin', location.href),
              new Response('dummy-' + i, { status: 200 }),
            );
          }
          const beforeCount = (await cache.keys()).length;
          const res = await fetch('./assets/ui/metal-v1/app-180.png');
          if (!res.ok) throw Error('Failed to fetch prune trigger asset: ' + res.status);
          for (let attempt = 0; attempt < 40; attempt++) {
            const keys = await cache.keys();
            if (keys.length <= 480) {
              const urls = new Set(keys.map(k => k.url));
              const protectedList = [...coreAssets, ...buildAssets].map(p => new URL(p, location.href).toString());
              const missingProtected = protectedList.filter(u => !urls.has(u));
              const remainingDummies = keys.filter(k => k.url.includes('dummy-runtime-')).length;
              return { beforeCount, afterCount: keys.length, missingProtected, remainingDummies, buildCount: buildAssets.length };
            }
            await new Promise(r => setTimeout(r, 50));
          }
          throw Error('Cache was not pruned below 480: ' + (await cache.keys()).length);
        }""")
        assert prune_check["beforeCount"] > 480, prune_check
        assert prune_check["afterCount"] <= 480, prune_check
        assert prune_check["buildCount"] >= 5, prune_check
        assert not prune_check["missingProtected"], prune_check
        assert prune_check["remainingDummies"] < 480, prune_check

        context.set_offline(True)
        page.reload(wait_until="domcontentloaded")
        page.wait_for_function("window.__kdcwEngine?.loader?.config?.tracks?.length")
        # Offline reload after >480 prune must boot the game UI & engine cleanly without missing startup chunks/config
        assert page.evaluate("""() => {
          const e = window.__kdcwEngine, c = e.loader.config;
          return c.tracks.length > 0 && c.characters.length > 0 && !!document.querySelector('#screen-title.active');
        }""")

        # Also verify a recently cached track after >480 pruning remains playable after offline reload
        context.set_offline(False)
        assert page.evaluate("""async () => {
          const e = window.__kdcwEngine, c = e.loader.config;
          await e.startRace(c.tracks.find(t => t.id === 'novice'),
            c.characters.find(d => d.edition === 'mk2'), 'timing', undefined, 1, 'normal');
          e.setPaused(true);
          return e.karts.length === 1;
        }""")
        post_track_count = page.evaluate("""async () => {
          const swText = await fetch('./sw.js', { cache: 'no-store' }).then(r => r.text());
          const cacheName = /const CACHE_VERSION = '([^']+)'/.exec(swText)[1];
          const cache = await caches.open(cacheName);
          return (await cache.keys()).length;
        }""")
        assert post_track_count <= 480, post_track_count
        context.set_offline(True)
        page.reload(wait_until="domcontentloaded")
        page.wait_for_function("window.__kdcwEngine?.loader?.config?.tracks?.length")
        assert page.evaluate("""async () => {
          const e = window.__kdcwEngine, c = e.loader.config;
          await e.startRace(c.tracks.find(t => t.id === 'novice'),
            c.characters.find(d => d.edition === 'mk2'), 'timing', undefined, 1, 'normal');
          e.setPaused(true);
          return [e.karts.length, !!e.collision];
        }""") == [1, True]

        # Offline map-editor and model-library routes must show explicit fallback when uncached
        ed_resp = page.goto(f"{args.preview}/map-editor/", wait_until="domcontentloaded")
        assert ed_resp is not None and ed_resp.status == 503, ed_resp and ed_resp.status
        assert page.evaluate("document.body.dataset.offlineFallback") == "map-editor"
        assert "离线" in page.inner_text("main h1") and page.locator("#screen-title").count() == 0

        lib_resp = page.goto(f"{args.preview}/map-editor/models/", wait_until="domcontentloaded")
        assert lib_resp is not None and lib_resp.status == 503, lib_resp and lib_resp.status
        assert page.evaluate("document.body.dataset.offlineFallback") == "model-library"
        assert "离线" in page.inner_text("main h1") and page.locator("#screen-title").count() == 0

        # Once cached online, offline navigation must return the real editor & model-library pages
        context.set_offline(False)
        page.goto(f"{args.preview}/map-editor/", wait_until="domcontentloaded")
        page.wait_for_function("document.querySelector('#status')?.dataset.error !== 'true' && document.querySelectorAll('select option').length > 8")
        page.wait_for_function("!document.querySelector('#status')?.textContent?.includes('正在加载')")
        page.goto(f"{args.preview}/map-editor/models/", wait_until="domcontentloaded")
        page.wait_for_function("document.querySelector('#library-count')?.textContent?.trim().length > 0")

        context.set_offline(True)
        page.goto(f"{args.preview}/map-editor/", wait_until="domcontentloaded")
        page.wait_for_function("document.querySelector('#status')?.dataset.error !== 'true' && document.querySelectorAll('select option').length > 8")
        page.goto(f"{args.preview}/map-editor/models/", wait_until="domcontentloaded")
        page.wait_for_function("document.querySelector('#library-count')?.textContent?.trim().length > 0")
        assert not errors, errors
        context.close()

        fresh = browser.new_context(service_workers="block")
        editor = fresh.new_page()
        editor.goto(f"{args.preview}/map-editor/", wait_until="domcontentloaded")
        editor.wait_for_function("document.querySelector('#status')?.dataset.error !== 'true' && document.querySelectorAll('select option').length > 8")
        editor.wait_for_function("!document.querySelector('#status')?.textContent?.includes('正在加载')")
        editor.locator("#track").select_option("sky")
        expect(editor.locator("#parts option")).to_have_count(34)
        editor.locator("#reverse").check()
        expect(editor.locator("#parts option")).to_have_count(42)
        editor.once("dialog", lambda dialog: dialog.accept())
        editor.locator("#blank-layout").click()
        expect(editor.locator("#parts option")).to_have_count(0)
        editor.locator("#undo").click()
        expect(editor.locator("#parts option")).to_have_count(42)
        library = fresh.new_page()
        library.goto(f"{args.preview}/map-editor/models/", wait_until="domcontentloaded")
        library.wait_for_function("document.querySelector('#library-count')?.textContent?.trim().length > 0")
        fresh.close()

        # Verify parallel race-start failure/delayed settlement/cancellation/retry cleanup (single-player & multiplayer)
        load_ctx = browser.new_context(service_workers="block", viewport={"width": 900, "height": 520})
        load_page = load_ctx.new_page()
        load_errors = []
        load_page.on("pageerror", lambda error: load_errors.append(str(error)))
        load_page.goto(args.dev, wait_until="domcontentloaded")
        load_page.wait_for_function("window.__kdcwEngine?.loader?.config?.tracks?.length")
        parallel_report = load_page.evaluate("""async () => {
          const e = window.__kdcwEngine;
          const config = e.loader.config;
          const port = config.tracks.find(t => t.id === 'port');
          const ice = config.tracks.find(t => t.id === 'ice');
          const driver = config.characters.find(c => c.edition === 'mk2');
          e.setQuality('low');
          e.introMode = 'off';

          const origCreate = e.loader.createAssembledKart.bind(e.loader);
          const origDispose = e.disposeAssembledKart.bind(e);
          const createdRoots = new Set();
          const disposedRoots = new Set();
          e.disposeAssembledKart = (v) => {
            disposedRoots.add(v.root);
            return origDispose(v);
          };

          const countLeakedRoots = () => {
            const inScene = new Set();
            e.scene.traverse(obj => inScene.add(obj));
            let leaked = 0;
            for (const r of createdRoots) {
              if (inScene.has(r) && !e.karts.some(k => k.visual.root === r)) leaked++;
            }
            return leaked;
          };

          // 1. Single-player injected failure + delayed resolution + immediate retry
          let callIdx = 0;
          let delayedResolved = false;
          e.loader.createAssembledKart = async (ck, carKey) => {
            const idx = callIdx++;
            if (idx === 1) throw new Error('injected kart assembly failure');
            if (idx === 2) {
              await new Promise(r => setTimeout(r, 120));
              const v = await origCreate(ck, carKey);
              delayedResolved = true;
              createdRoots.add(v.root);
              return v;
            }
            const v = await origCreate(ck, carKey);
            createdRoots.add(v.root);
            return v;
          };

          let caughtFailure = false;
          try {
            await e.startRace(port, driver, 'prop', undefined, 1, 'normal');
          } catch (err) {
            caughtFailure = /injected kart assembly failure/.test(String(err));
          }
          if (!caughtFailure) throw Error('Expected startRace to reject on injected kart failure');
          if (e.karts.length !== 0) throw Error('Expected 0 karts after failure, got ' + e.karts.length);

          await new Promise(r => setTimeout(r, 220));
          if (!delayedResolved) throw Error('Delayed kart never resolved to verify late disposal');
          const leakedAfterFail = countLeakedRoots();
          for (const r of createdRoots) {
            if (!disposedRoots.has(r)) throw Error('Undisposed kart root after failure');
          }

          // Immediate retry after failure
          e.loader.createAssembledKart = async (ck, carKey) => {
            const v = await origCreate(ck, carKey);
            return v;
          };
          await e.startRace(port, driver, 'prop', undefined, 1, 'normal');
          e.setPaused(true);
          if (e.karts.length !== 6) throw Error('Retry startRace failed: karts=' + e.karts.length);

          // 2. Single-player mid-load cancel & track switch
          createdRoots.clear();
          disposedRoots.clear();
          let slowCancelCount = 0;
          let markStarted;
          const midLoadStarted = new Promise(r => { markStarted = r; });
          e.loader.createAssembledKart = async (ck, carKey) => {
            const n = slowCancelCount++;
            if (n === 0) markStarted();
            await new Promise(r => setTimeout(r, n === 1 ? 160 : 40));
            const v = await origCreate(ck, carKey);
            createdRoots.add(v.root);
            return v;
          };
          const stalePromise = e.startRace(port, driver, 'prop', undefined, 1, 'normal');
          await midLoadStarted;
          await new Promise(r => setTimeout(r, 50));
          e.loader.createAssembledKart = origCreate;
          await e.startRace(ice, driver, 'prop', undefined, 1, 'normal');
          e.setPaused(true);
          await stalePromise;
          await new Promise(r => setTimeout(r, 220));
          const leakedAfterSwitch = countLeakedRoots();
          for (const r of createdRoots) {
            if (!disposedRoots.has(r)) throw Error('Stale track-switch kart root was not disposed');
          }
          if (e.currentTrackInfo.id !== 'ice' || e.karts.length !== 6 || e.activeTrack.visualScene.parent !== e.scene) {
            throw Error('New race state corrupted after stale load settled');
          }

          // 3. Multiplayer cancel/failure & retry
          createdRoots.clear();
          disposedRoots.clear();
          const mpStub = {
            isHost: true,
            localPeerId: 'local-host',
            localPingMs: 0,
            hostClockOffsetMs: 0,
            shouldSendState() { return false; },
            broadcastItemEffect() {},
            broadcastBattleFeed() {},
            broadcastRaceResults() {},
            broadcastWorldSnapshot() {},
            sendGuestKartState() {},
          };
          const makePayload = (trackId) => ({
            trackId,
            mode: 'prop',
            laps: 1,
            aiDifficulty: 'normal',
            reverseTrack: false,
            mirrorTrack: false,
            crazyItems: false,
            slots: Array.from({ length: 4 }, (_, i) => ({
              slotIndex: i,
              peerId: i === 0 ? 'local-host' : 'ai-' + i,
              nickname: i === 0 ? 'Host' : 'AI-' + i,
              controlType: i === 0 ? 'human' : 'ai',
              charId: driver.id,
              carId: driver.carId,
            })),
          });
          let mpIdx = 0;
          e.loader.createAssembledKart = async (ck, carKey) => {
            const idx = mpIdx++;
            if (idx === 0) throw new Error('injected mp failure');
            await new Promise(r => setTimeout(r, 140));
            const v = await origCreate(ck, carKey);
            createdRoots.add(v.root);
            return v;
          };
          let mpFailed = false;
          try {
            await e.startMultiplayerRace(mpStub, makePayload('port'));
          } catch (err) {
            mpFailed = /injected mp failure/.test(String(err));
          }
          if (!mpFailed || e.karts.length !== 0) throw Error('Expected MP failure cleanup');
          await new Promise(r => setTimeout(r, 220));
          for (const r of createdRoots) {
            if (!disposedRoots.has(r)) throw Error('Undisposed MP kart after failure');
          }

          createdRoots.clear();
          disposedRoots.clear();
          let mpCancelCount = 0;
          let markMpStarted;
          const mpLoadStarted = new Promise(r => { markMpStarted = r; });
          e.loader.createAssembledKart = async (ck, carKey) => {
            if (mpCancelCount++ === 0) markMpStarted();
            await new Promise(r => setTimeout(r, 150));
            const v = await origCreate(ck, carKey);
            createdRoots.add(v.root);
            return v;
          };
          const staleMp = e.startMultiplayerRace(mpStub, makePayload('port'));
          await mpLoadStarted;
          await new Promise(r => setTimeout(r, 30));
          e.cleanupRace();
          e.loader.createAssembledKart = origCreate;
          await e.startMultiplayerRace(mpStub, makePayload('ice'));
          e.setPaused(true);
          await staleMp;
          await new Promise(r => setTimeout(r, 220));
          const leakedAfterMp = countLeakedRoots();
          for (const r of createdRoots) {
            if (!disposedRoots.has(r)) throw Error('Stale cancelled MP kart root was not disposed');
          }
          if (e.currentTrackInfo.id !== 'ice' || e.karts.length !== 4 || e.activeTrack.visualScene.parent !== e.scene) {
            throw Error('Retried MP race state corrupted');
          }
          return { leakedAfterFail, leakedAfterSwitch, leakedAfterMp };
        }""")
        assert parallel_report == {"leakedAfterFail": 0, "leakedAfterSwitch": 0, "leakedAfterMp": 0}, parallel_report
        assert not load_errors, load_errors
        load_ctx.close()

        peer = browser.new_context(service_workers="block", viewport={"width": 1920, "height": 1080})
        def client():
            tab = peer.new_page()
            def expose(route):
                response = route.fetch()
                route.fulfill(response=response, body=response.text().replace("ui.init();", "ui.init(); window.kartUi = ui;"))
            tab.route("**/src/main.ts*", expose)
            tab.goto(args.dev, wait_until="domcontentloaded")
            tab.wait_for_function("window.kartUi && window.__kdcwEngine?.loader?.config?.tracks?.length")
            tab.evaluate("""() => {
              const e = window.__kdcwEngine, mp = window.kartUi.mp;
              e.setQuality('low'); e.introMode = 'off';
              mp.openPeerJsHost = async () => { throw Error('Use local WebRTC'); };
              const join = mp.connectToHostAndJoin.bind(mp);
              mp.connectToHostAndJoin = (a,b,c,d) => join(a,b,c,d,true);
            }""")
            tab.locator("#btn-mode-online").click()
            return tab

        host, guest = client(), client()
        room_input = guest.locator("#lobby-room-input")
        room_input.press("Enter")
        expect(guest.locator("#lobby-entry-status")).to_have_text("请输入房间码")
        room_input.fill("ABC")
        room_input.press("Enter")
        expect(guest.locator("#lobby-entry-status")).to_have_text("请输入完整的 6 位房间码")
        guest.evaluate("""() => {
          const mp = kartUi.mp, join = mp.joinRoom.bind(mp);
          mp.joinRoom = async (...args) => { mp.joinRoom = join; throw Error('测试：连接超时'); };
        }""")
        room_input.fill("ABC123")
        room_input.press("Enter")
        expect(guest.locator("#lobby-entry-status")).to_have_text("测试：连接超时")
        expect(guest.locator("#btn-join-room")).to_be_enabled()
        host.locator("#lobby-nickname").fill("Host")
        host.locator("#btn-create-room").click()
        expect(host.locator("#lobby-room")).to_be_visible(timeout=15000)
        code = host.locator("#lobby-code-display").inner_text()
        host.evaluate("""() => Object.defineProperty(navigator.clipboard, 'writeText', {
          configurable:true, value: () => Promise.reject(new Error('Clipboard denied for test'))
        })""")
        host.locator("#btn-copy-code").click()
        expect(host.locator("#lobby-notice input")).to_have_value(code)
        host.keyboard.press("Escape")
        expect(host.locator("#btn-copy-code")).to_be_focused()
        guest.locator("#lobby-nickname").fill("Guest")
        room_input.fill(code)
        room_input.press("Enter")
        expect(guest.locator("#lobby-room")).to_be_visible(timeout=15000)
        expect(guest.locator("#lobby-notice")).to_be_hidden()
        expect(host.locator("#btn-lobby-start")).to_be_disabled()
        expect(host.locator("#lobby-wait-hint")).to_contain_text("等待 1 名车手准备")
        expect(guest.locator("#lobby-track-select")).to_be_disabled()
        expect(guest.locator("#lobby-laps-select")).to_be_disabled()
        expect(guest.locator("#btn-lobby-start")).to_be_hidden()

        host.locator("#btn-lobby-tracks-mk2").click()
        host.locator("#lobby-track-select").select_option("novice")
        host.locator("#lobby-laps-select").select_option("1")
        host.locator("#lobby-mode-select").select_option("race")
        host.locator("#lobby-mirror-toggle").check()
        expect(guest.locator("#lobby-track-select option:checked")).to_have_text("摩尔小镇")
        for tab in [host, guest]:
            cover = tab.locator("#lobby-track-thumb")
            expect(cover).to_have_attribute("src", "assets/ui/mk2/tracks/thumb_novice.png")
            tab.wait_for_function("document.querySelector('#lobby-track-thumb').naturalWidth > 0")
        assert "wide-gold.png" in host.locator("#btn-lobby-start").evaluate(
            "(button) => getComputedStyle(button, '::after').borderImageSource"
        )
        expect(guest.locator("#lobby-rule-readout")).to_contain_text("本场 1 圈")
        expect(guest.locator("#lobby-rule-readout")).to_contain_text("镜像")
        expect(guest.locator("#lobby-mode-select")).to_have_value("race")
        host.locator("#lobby-weather").check()
        expect(guest.locator("#lobby-weather")).to_be_checked()
        expect(guest.locator("#lobby-weather")).to_be_disabled()
        expect(guest.locator("#lobby-rule-readout")).to_contain_text("随机天气")
        host.locator("#lobby-cup-exclude-custom").check()
        expect(guest.locator("#lobby-cup-exclude-custom")).to_be_checked()
        expect(guest.locator("#lobby-cup-exclude-custom")).to_be_disabled()
        expect(guest.locator("#lobby-random-exclude-custom")).not_to_be_checked()
        host.locator("#lobby-cup-select").select_option("3")
        expect(guest.locator("#lobby-rule-readout")).to_contain_text("3 站杯赛")
        expect(guest.locator("#lobby-rule-readout")).to_contain_text("开赛时抽取赛道与圈数")
        expect(guest.locator("#lobby-rule-readout")).to_contain_text("仅抽取一代和二代赛道")
        host.locator("#lobby-cup-select").select_option("0")
        host.locator("#btn-lobby-random").click()
        expect(guest.locator("#lobby-rule-readout")).to_contain_text("AI 难度抽签")
        expect(guest.locator("#lobby-rule-readout")).not_to_contain_text("仅抽取一代和二代赛道")
        host.locator("#lobby-random-exclude-custom").check()
        expect(guest.locator("#lobby-random-exclude-custom")).to_be_checked()
        expect(guest.locator("#lobby-random-exclude-custom")).to_be_disabled()
        expect(guest.locator("#lobby-rule-readout")).to_contain_text("仅抽取一代和二代赛道")
        host.locator("#btn-lobby-random").click()
        expect(guest.locator("#lobby-rule-readout")).to_contain_text("本场 1 圈")

        ready = guest.locator("#btn-lobby-ready")
        ready.click()
        expect(host.locator("#btn-lobby-start")).to_be_enabled()
        expect(ready).to_have_text("取消准备")
        screenshot_dir = os.environ.get("KART_UI_SCREENSHOTS")
        if screenshot_dir:
            host.screenshot(path=str(Path(screenshot_dir) / "webrtc-ready.png"))
        ready.click()
        expect(host.locator("#btn-lobby-start")).to_be_disabled()

        if screenshot_dir:
            shots = Path(screenshot_dir)
            host.screenshot(path=str(shots / "webrtc-host.png"))
            guest.screenshot(path=str(shots / "webrtc-guest.png"))

        guest.locator("#btn-lobby-leave").click()
        expect(guest.locator("#lobby-entry")).to_be_visible()
        expect(guest.locator("#lobby-notice")).to_contain_text("已离开")
        expect(host.locator("#lobby-room-summary")).to_contain_text("车位 1/")
        room_input.fill(code)
        room_input.press("Enter")
        expect(host.locator("#lobby-room-summary")).to_contain_text("车位 2/", timeout=15000)
        host.locator("#lobby-player-list button[data-transfer]").click()
        expect(guest.locator("#btn-lobby-start")).to_be_visible(timeout=20000)
        expect(guest.locator("#lobby-notice")).to_contain_text("新房主")
        expect(host.locator("#btn-lobby-ready")).to_be_visible(timeout=20000)
        expect(host.locator("#lobby-rule-readout")).to_contain_text("本场 1 圈")
        host.locator("#btn-lobby-ready").click()
        expect(guest.locator("#btn-lobby-start")).to_be_enabled()
        guest.locator("#btn-lobby-start").click()
        for tab in [host, guest]:
            tab.wait_for_function("window.__kdcwEngine.raceElapsed > .05", timeout=60000)
            assert tab.evaluate("""() => {
              const e = window.__kdcwEngine;
              return e.currentTrackInfo.id === 'novice' && e.raceTotalLaps === 1 && e.isMirroredTrack && !!e.raceWeather;
            }""")
        weather_style = """() => {
          const weather = window.__kdcwEngine.raceWeather;
          return [weather.points.material.uniforms.uColor.value.getHex(), weather.fall, weather.drift];
        }"""
        assert host.evaluate(weather_style) == guest.evaluate(weather_style)

        # Verify early race_go buffering & snapshot waitingForRaceGo failsafe
        early_go_check = host.evaluate("""async () => {
          const e = window.__kdcwEngine, ui = window.kartUi;
          const driver = e.loader.config.characters.find(c => c.edition === 'mk2');
          e.cleanupRace();
          const payload = {
            trackId: 'port',
            mode: 'prop',
            laps: 1,
            aiDifficulty: 'normal',
            reverseTrack: false,
            mirrorTrack: false,
            crazyItems: false,
            slots: [{
              slotIndex: 0,
              peerId: ui.mp.localPeerId || 'guest-peer',
              nickname: 'Guest',
              controlType: 'human',
              charId: driver.id,
              carId: driver.carId,
            }],
          };
          const guestMpStub = {
            isHost: false,
            localPeerId: ui.mp.localPeerId || 'guest-peer',
            localPingMs: 0,
            hostClockOffsetMs: 0,
            shouldSendState() { return false; },
          };
          ui.mp.onRaceGo(Date.now() + 300, 1.2);
          await e.startMultiplayerRace(guestMpStub, payload);
          const beforeGoClear = e.waitingForRaceGo;
          if (ui.pendingRaceGo) {
            const p = ui.pendingRaceGo;
            ui.pendingRaceGo = null;
            e.beginSyncedCountdown(p.startAtHostMs, p.volcanoClock);
          }
          const clearedByBufferedGo = !e.waitingForRaceGo;

          // Also simulate missed race_go: waitingForRaceGo true -> world_snapshot unlocks immediately
          e.waitingForRaceGo = true;
          e.isOnlineHost = false;
          e.isRejoiningRace = false;
          e.applyWorldSnapshot({
            type: 'world_snapshot',
            hostTimeMs: Date.now(),
            raceElapsed: 1.4,
            volcanoClock: 1.4,
            karts: [],
            items: { inactiveBoxIndices: [], hazards: [], projectiles: [] },
          });
          const clearedBySnapshot = !e.waitingForRaceGo && Math.abs(e.raceElapsed - 1.4) < 0.1;
          e.cleanupRace();
          return { beforeGoClear, clearedByBufferedGo, clearedBySnapshot };
        }""")
        assert early_go_check == {"beforeGoClear": True, "clearedByBufferedGo": True, "clearedBySnapshot": True}, early_go_check

        # Verify local Vite dev /api/leaderboard returns real application/json (in-memory test store)
        lb_dev = host.evaluate(r"""async () => {
          const getEmpty = await fetch('./api/leaderboard?track=port&dir=forward&mirror=0&laps=3&period=all');
          const emptyCt = getEmpty.headers.get('content-type') || '';
          const emptyJson = await getEmpty.json();
          const postRes = await fetch('./api/leaderboard', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'startup_test_client' },
            body: JSON.stringify({
              trackId: 'port',
              reversed: false,
              mirrored: false,
              laps: 3,
              time: 49.5,
              playerName: 'StartupTester',
              charKey: 'molele',
              carKey: 'molelecar01',
              clientSubmissionId: 'startup_test_run_1',
            }),
          });
          const postJson = await postRes.json();
          const getAll = await fetch('./api/leaderboard?track=port&dir=forward&mirror=0&laps=3&period=all');
          const allJson = await getAll.json();
          const missingGhost = await fetch('./api/leaderboard?ghostId=nonexistent_ghost_id').then(r => r.json());
          return { emptyCt, emptyJson, postStatus: postRes.status, postJson, allJson, missingGhost };
        }""")
        assert "application/json" in lb_dev["emptyCt"] and lb_dev["emptyJson"]["configured"] is True, lb_dev
        assert lb_dev["postStatus"] == 200 and lb_dev["postJson"]["ok"] is True, lb_dev
        assert lb_dev["postJson"]["entry"]["verification"] == "client_reported", lb_dev
        assert len(lb_dev["allJson"]["entries"]) >= 1 and lb_dev["allJson"]["entries"][0]["playerName"] == "StartupTester", lb_dev
        assert lb_dev["missingGhost"]["status"] == "not_found", lb_dev

        # Verify multiplayer track version mismatch triggers explicit prompt and returns to lobby
        mismatch_notice = host.evaluate("""async () => {
          const ui = window.kartUi;
          ui.openLobby();
          ui.engine.loader.getRaceTrackVersion = async () => 'port:0:0:different99';
          const ok = await ui.checkOnlineTrackVersion({
            trackId: 'port', mode: 'prop', laps: 1, aiDifficulty: 'normal',
            reverseTrack: false, mirrorTrack: false, crazyItems: false,
            trackVersion: 'port:0:0:hostdigest', slots: [],
          });
          return { ok, notice: document.getElementById('lobby-notice')?.textContent?.trim() || '' };
        }""")
        assert mismatch_notice["ok"] is False and "赛道版本校验失败" in mismatch_notice["notice"], mismatch_notice

        browser.close()
    print("Startup: release shell, recognized cache migration, offline reload, direct editor/library, prop, timing and two WebRTC clients.")


if __name__ == "__main__":
    main()
# @origin: NyxKy
