"""Chrome smoke test for the standalone third-edition bay. Run with npm run regression."""
import argparse
import json
from playwright.sync_api import sync_playwright


LAP_MATRIX = r"""async () => {
  const e = window.__kdcwEngine;
  const { KartAI } = await import('/src/game/KartAI.ts');
  const { bayTrack } = await import('/src/assets/BayTrack.ts');
  const results = [];
  // Cloned meshes should share the same GLB geometry as the classic garage.
  if (!e.karts.length) throw Error('Empty grid');
  e.setPaused(true);
  const fixtures = ['Bay sloop','Bay ferry','Bay schooner','Bay tug','Bay launch',
                    'Canvas vanes','Hilltop mill','Island hamlets','Harbour lights',
                    'Bay market clock','Market hours','Market minutes','Market seconds'];
  const pending = new Set(fixtures);
  for (const name of fixtures) {
    const obj = e.scene.getObjectByName(name);
    if (!obj?.geometry.index?.count || obj.count === 0) throw Error('Missing scenery: ' + name);
    obj.geometry.addEventListener('dispose', () => pending.delete(name));
  }
  const rotor = e.scene.getObjectByName('Canvas vanes');
  const angle = rotor.rotation.z;
  e.bayVisual.update(.5);
  if (!(rotor.rotation.z < angle)) throw Error('Windmill did not rotate');
  const options = e.ultraOptions;
  for (const [level, enabled, expected] of [['high',true,448], ['medium',true,0], ['low',true,0],
    ['ultra',true,640], ['ultra',false,0], ['high',true,448]]) {
    e.setQuality(level, {...options, waterReflections:enabled});
    e.camera.position.set(127,3.8,28);
    e.camera.lookAt(186,6.8,4);
    e.renderer.render(e.scene, e.camera);
    const {harborReady,harborMap} = e.bayVisual.reflection.uniforms;
    if ((harborMap.value?.image.width ?? 0) !== expected || !!harborReady.value !== !!expected)
      throw Error('Unexpected reflection target for ' + level);
  }
  const oldMirror = e.bayVisual.reflection;

  for (const k of e.karts) {
    const [car, driver] = await Promise.all([e.loader.getKartGltf(k.car.key), e.loader.getCharGltf(k.character.key)]);
    for (const src of [car, driver]) {
      const meshes = new Set();
      src.scene.traverse(node => { if (node.isMesh) meshes.add(node.geometry); });
      if (!k.visual.bodyMeshes.some(m => meshes.has(m.geometry))) throw Error('Missing original kart or driver');
    }
  }
  if (e.loader.config.tracks.some(t => t.id === bayTrack.id)) throw Error('Bay III leaked into legacy track pools');
  for (const reverseTrack of [false, true]) {
    const layout = await e.loader.getApprovedTrackLayout(bayTrack.id, reverseTrack);
    for (const mirrorTrack of [false, true]) {
      await e.startRace(bayTrack, e.loader.config.characters[0], 'timing', undefined, 1, 'normal',
        { reverseTrack, mirrorTrack });
      e.setPaused(true);
      const second = e.scene.getObjectByName('Market seconds');
      if (second?.count !== 4) throw Error('Missing clock face');
      const pose = second.matrix.clone();
      second.getMatrixAt(0, pose);
      const initial = Math.atan2(pose.elements[1], pose.elements[0]);
      e.bayVisual.update(1);
      second.getMatrixAt(0, pose);
      const delta = Math.atan2(pose.elements[1], pose.elements[0]) - initial;
      const step = (mirrorTrack ? 1 : -1) * Math.PI / 30;
      if (Math.abs(Math.sin(delta - step)) > 1e-5 || Math.cos(delta - step) < 0)
        throw Error('Clock hands not moving clockwise');
      const { collision, graph, activeTrack: track } = e;
      const meta = track.meta;
      const parts = meta.propBoxes.length + meta.stunNpcs.length + meta.jumpPlatforms.length +
        track.collisionScene.children.filter(o => o.userData.placedBoost).length;
      if (meta.id !== bayTrack.id || parts !== layout.parts.length) throw Error('Unexpected track or lost placements');
      if (e.scene.children.filter(c => c.name === 'Bay III · harbor').length !== 1) throw Error('Bay scenery lifecycle');
      for (const n of meta.raceGraph.nodes) {
        if (!collision.raycastRoadColumn(n.x, n.z, n.y).hit) throw Error('Missing road under node ' + n.index);
      }
      const kart = e.getLocalKart(), ai = new KartAI(3, 'normal'), dt = 1 / 60;
      kart.isPlayer = false;
      const context = { courseLaunches: e.aiCourseLaunches, allKarts: [kart] };
      let frame = 0;
      for (; frame < 60 * 160 && !kart.finished; frame++) {
        const input = ai.computeInput(kart, null, graph, dt, [], collision, true, context);
        kart.update(dt, input, collision, graph, 1, frame * dt, e.audio, true);
        if (kart.respawnBlinkTimer > 0) throw Error('Unexpected reset at ' + kart.trackS);
      }
      if (!kart.finished) throw Error('Bay III lap timed out');
      results.push({reverseTrack, mirrorTrack, parts, frame});
    }
  }
  e.cleanupRace();
  if (pending.size) throw Error('Scenery not released: ' + [...pending]);
  if (oldMirror.uniforms.harborMap.value || oldMirror.masks.size) throw Error('Leaked bay reflection');
  if (e.scene.getObjectByName('Bay III · harbor')) throw Error('Leaked harbor');
  return results;
}"""


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://127.0.0.1:5173")
    parser.add_argument("--browser")
    args = parser.parse_args()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=args.browser,
                                     args=["--enable-unsafe-swiftshader", "--use-angle=swiftshader"])
        page = browser.new_page(service_workers="block", viewport={"width": 1280, "height": 720})
        errors = []
        page.on("pageerror", lambda exc: errors.append(str(exc)))
        page.goto(args.url, wait_until="domcontentloaded")
        page.wait_for_function("window.__kdcwEngine?.loader?.config?.tracks?.length")
        page.locator("#btn-edition-mk3").click()
        # Preload of a legacy title-screen backdrop may already be in progress.
        # All subsequent requests for the old course must be unnecessary.
        def block_old(route):
            errors.append(route.request.url)
            route.abort()

        page.route("**/assets/tracks/port/**", block_old)
        assert page.locator(".third-logo").is_visible()
        assert not page.locator("#btn-mode-online").is_visible()
        page.locator("#btn-mode-prop").click()
        page.wait_for_function("window.__kdcwEngine.showcaseAssembled?.driverGroup.children.length")
        page.locator("#btn-char-next").click()
        assert not page.locator("#sp-random-exclude-wrap").is_visible()
        assert page.locator("#track-grid [data-track-id=mk3_port]").count() == 1
        page.set_viewport_size({"width": 390, "height": 844})
        page.wait_for_function("""() => {
          const image = document.querySelector('#track-preview-img');
          return image.complete && image.naturalWidth && image.clientHeight >= image.parentElement.clientHeight - 2;
        }""")
        page.set_viewport_size({"width": 1280, "height": 720})
        page.locator("#btn-track-start").click()
        page.wait_for_function("!!window.__kdcwEngine.bayVisual")
        print("Bay III", json.dumps(page.evaluate(LAP_MATRIX)))
        browser.close()
        assert not errors, errors


if __name__ == "__main__":
    main()
