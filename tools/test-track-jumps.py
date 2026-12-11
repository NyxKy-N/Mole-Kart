# nk-ref: NyxKy
"""Run from web with Vite running. Requires Python Playwright and Chromium.

python tools/test-track-jumps.py --url http://127.0.0.1:5173
Pass --browser to use an installed Chrome executable instead of Playwright's Chromium.
"""

import argparse
import json

from playwright.sync_api import sync_playwright


async_matrix = r"""async () => {
  const engine = window.__kdcwEngine;
  const { KartAI } = await import('/src/game/KartAI.ts');
  const { Vector3, Box3 } = await import('/node_modules/.vite/deps/three.js');
  const tracks = engine.loader.config.tracks;
  const driver = engine.loader.config.characters.find(character => character.edition === 'mk2');
  const candidates = engine.loader.getCars().filter(car => car.edition === 'mk2');
  const selected = [candidates[0], candidates[Math.floor(candidates.length / 2)], candidates.at(-1)];
  const failure = [], widths = [], laps = [];
  let crossings = 0;
  const dt = 1 / 60;
  const load = async (id, car, mirrorTrack, reverseTrack = true) => {
    await engine.startRace(tracks.find(track => track.id === id), driver, 'timing', undefined, 1, 'normal',
      { playerCar: car, reverseTrack, mirrorTrack });
    engine.setPaused(true);
    const kart = engine.getLocalKart();
    kart.isPlayer = false;
    return kart;
  };

  // Select visually narrow and wide vehicles from the installed roster. Track wall clearance uses the game's shared radius.
  for (const car of selected) {
    const kart = await load('sky', car, false);
    kart.visual.root.updateMatrixWorld(true);
    const box = new Box3().setFromObject(kart.visual.chassisGroup, true);
    const wheels = [...kart.visual.frontWheels, ...kart.visual.rearWheels];
    const axle = wheels.map(wheel => kart.visual.chassisGroup.worldToLocal(wheel.getWorldPosition(new Vector3())).x);
    const width = axle.length ? Math.max(...axle) - Math.min(...axle) : box.getSize(new Vector3()).x;
    widths.push({ car, width });
  }
  widths.sort((a, b) => a.width - b.width);
  const vehicles = [widths[0], widths.at(-1)];
  if (Math.abs(vehicles[0].width - vehicles[1].width) < 0.03) throw new Error('The tested cars need distinct axle widths');

  for (const id of ['sky', 'mk1_sky', 'maple', 'mk1_maple', 'factory', 'mk1_factory', 'pirate_ship']) {
    for (const mirror of [false, true]) {
      for (const { car, width } of vehicles) {
        const kart = await load(id, car, mirror);
        const collision = engine.collision, graph = engine.graph;
        const pads = engine.activeTrack.meta.jumpPlatforms.filter(pad => pad.approachOnly && pad.landing);
        if (!pads.length) failure.push({ id, mirror, issue: 'no guided launch found' });
        for (const pad of pads) {
          const direction = new Vector3(...pad.forward);
          const start = new Vector3(...pad.pos), landing = new Vector3(...pad.landing);
          const side = new Vector3(direction.z, 0, -direction.x);
          const edge = Math.min(3.2, (pad.footprint?.width ?? 12) / 2 - width / 2 - 0.5);
          for (const speed of [8, 29]) {
            for (const offset of [-edge, 0, edge]) {
              const from = start.clone().addScaledVector(direction, -4.5).addScaledVector(side, offset);
              const floor = collision.raycastRoadColumn(from.x, from.z, from.y);
              const scenario = { id, mirror, car: car.id, speed, offset: +offset.toFixed(2), start: pad.pos };
              crossings++;
              if (!floor.hit || Math.abs(floor.y - start.y) > 5) {
                failure.push({ ...scenario, issue: 'approach does not have a usable floor' });
                continue;
              }
              kart.reset(from.setY(floor.y + 0.14), direction);
              kart.forwardSpeed = speed;
              kart.vel.copy(direction).multiplyScalar(speed);
              const input = { throttle: 0, steer: 0, drift: false, useItem: false };
              let landed = false;
              for (let frame = 0; frame < 360; frame++) {
                kart.update(dt, input, collision, graph, 10, frame * dt, engine.audio, true);
                if (kart.respawnBlinkTimer > 0) break;
                if (kart.jumpPadCount && kart.grounded && kart.pos.distanceTo(landing) < 3) { landed = true; break; }
              }
              if (!landed) failure.push({ ...scenario, issue: 'did not land in the target zone', jumps: kart.jumpPadCount });
            }
          }
        }
      }
    }
  }

  for (const [id, reversed, mirrored] of [['sky', false, false], ['sky', true, true], ['mk1_sky', false, false]]) {
    await engine.startRace(tracks.find(track => track.id === id), driver, 'timing', undefined, 1, 'normal', {
      reverseTrack: reversed, mirrorTrack: mirrored,
      draftTrial: { layout: { version: 2, trackId: id, reversed, mirrored: false, parts: [] } },
    });
    engine.setPaused(true);
    const kart = engine.getLocalKart(), collision = engine.collision;
    const balls = engine.activeTrack.meta.bouncePads.filter(pad => pad.sphereRadius);
    const scenario = { id, reversed, mirrored };
    if (engine.trackActors.dragonMouths.length !== 1 || !/head/i.test(engine.trackActors.dragonMouths[0].name)) {
      failure.push({ ...scenario, issue: 'Expected one dragon with a head joint in the draft trial' });
    }
    if (id === 'sky' && balls.length !== 2) {
      failure.push({ ...scenario, issue: 'Expected both balloons in the draft trial' });
    }
    for (const { pos: [x, y, z], sphereRadius: radius } of balls) {
      const crown = collision.raycastRoadColumn(x, z, y + radius);
      const side = new Vector3(x + radius - 0.1, y, z);
      const inbound = new Vector3(-12, 0, 0);
      if (!crown.hit || Math.abs(crown.y - (y + radius)) > 0.2 ||
          !collision.resolveSphereBouncePushout(side, inbound) || inbound.x <= 0) {
        failure.push({ ...scenario, issue: 'Balloon crown or side collision missing', x, z });
      }
      kart.reset(new Vector3(x, y + radius + 2, z), new Vector3(0, 0, -1));
      kart.grounded = false;
      kart.vel.y = -22;
      const input = { throttle: 0, steer: 0, drift: false, useItem: false };
      for (let frame = 0; frame < 18 && kart.vel.y <= 0; frame++) {
        kart.update(dt, input, collision, engine.graph, 10, 1, engine.audio, true);
      }
      if (kart.vel.y < 15) failure.push({ ...scenario, issue: 'Balloon crown did not bounce the kart', x, z });
    }
  }

  for (const id of ['sky', 'factory', 'farm', 'pirate_ship']) {
    for (const mirror of [false, true]) {
      for (const difficulty of ['easy', 'normal', 'hard', 'master']) {
        const kart = await load(id, vehicles[mirror ? 1 : 0].car, mirror);
        const ai = new KartAI(3, difficulty), collision = engine.collision, graph = engine.graph;
        const context = { courseLaunches: engine.aiCourseLaunches, allKarts: [kart] };
        let lastRespawn = false, respawns = 0;
        for (let frame = 0; frame < 60 * 180 && !kart.finished; frame++) {
          const input = ai.computeInput(kart, null, graph, dt, [], collision, true, context);
          kart.update(dt, input, collision, graph, 1, frame * dt, engine.audio, true);
          const respawning = kart.respawnBlinkTimer > 0;
          if (respawning && !lastRespawn) respawns++;
          lastRespawn = respawning;
        }
        laps.push({ id, mirror, difficulty, finished: kart.finished, respawns });
        if (!kart.finished) failure.push({ id, mirror, difficulty, issue: 'AI did not finish', progress: kart.trackS, respawns });
      }
    }
  }
  const sceneryCenters = () => new Map(engine.trackActors.scenery
    .filter(({ motion }) => motion === 'tree' || motion === 'tent')
    .map(({ obj }) => [obj.name, new Box3().setFromObject(obj).getCenter(new Vector3())]));
  let sceneryReloads = 0;
  for (const [id, reverse, mirror] of [['manor', false, false], ['manor', true, true], ['mk1_manor', false, false]]) {
    await load(id, vehicles[0].car, mirror, reverse);
    const cached = engine.activeTrack, centers = sceneryCenters();
    engine.trackActors.update(9.2, [], dt, true);
    engine.cleanupRace();
    await load(id, vehicles[0].car, mirror, reverse);
    const reloaded = sceneryCenters();
    if (engine.activeTrack !== cached || !centers.size || !centers.has('tents_7_mov_world') ||
        centers.size !== reloaded.size) {
      failure.push({ id, reverse, mirror, issue: 'Expected cached track with trees and tent' });
    } else {
      for (const [name, before] of centers) {
        const after = reloaded.get(name);
        if (!after || before.distanceTo(after) > 0.001) {
          failure.push({ id, reverse, mirror, name, issue: 'Scenery moved after cached track reload' });
        }
      }
    }
    sceneryReloads++;
  }
  engine.cleanupRace();
  return { crossings, vehicles: vehicles.map(({car, width}) => [car.id, width]), laps, sceneryReloads, failure };
}"""


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://127.0.0.1:5173")
    parser.add_argument("--browser")
    args = parser.parse_args()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(
            executable_path=args.browser, args=["--enable-unsafe-swiftshader", "--use-angle=swiftshader"]
        )
        page = browser.new_page(service_workers="block", viewport={"width": 960, "height": 540})
        page.goto(args.url, wait_until="domcontentloaded")
        page.wait_for_function("window.__kdcwEngine")
        result = page.evaluate(async_matrix)
        browser.close()
    print(json.dumps(result, indent=2))
    return bool(result["failure"])


if __name__ == "__main__":
    raise SystemExit(main())
# @origin: NyxKy
