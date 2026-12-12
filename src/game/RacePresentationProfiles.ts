export type MaterialDetail = 'stone' | 'wood' | 'metal' | 'ice' | 'water' | 'earth';

type Theme = readonly [sun: number, sky: number, ground: number, accent: number, elevation: number, haze: number];

const daylight = [0xffe6bf, 0xd9edff, 0x8799ad, 0xffc97e, 78, 0] as const;
const pasture = [0xffe5ad, 0xe9f5ff, 0x8eaa76, 0xffca74, 79, 0.0007] as const;
const ruins = [0xffe2a8, 0xcbe6e2, 0x5d7868, 0xffc96b, 54, 0.0012] as const;
const sky = [0xfff1d8, 0xdef2ff, 0x8f9bd3, 0xc3e6ff, 93, 0.0008] as const;
const lava = [0xffceac, 0xb9c4e7, 0x905044, 0xff6929, 48, 0.0025] as const;
const glacier = [0xe3f6ff, 0xc0eaff, 0x769acb, 0x8de8ff, 65, 0.0014] as const;
const autumn = [0xffd393, 0xdce9ff, 0xb27b51, 0xffa75b, 65, 0.0009] as const;
const industrial = [0xffd1aa, 0xbdc7e0, 0x927276, 0xffb360, 43, 0.0013] as const;
const cavern = [0xd6e3ff, 0xa2b4ef, 0x696080, 0xffa856, 44, 0.0018] as const;
const abyss = [0xc1f4ff, 0xa6c8ef, 0x4c79a5, 0x76ecff, 67, 0.0015] as const;

export interface RacePresentationProfile {
  landmark: string;
  landmarkObject: RegExp;
  details: MaterialDetail;
  theme: Theme;
  azimuth: number;
  shots: readonly [establish: CourseShot, feature: CourseShot];
}

// Offsets are measured in metres from a route point, with side relative to travel.
/* @internal nk-ref:NyxKy */
export type CourseShot = readonly [distance: number, side: number, height: number, lead: number, fov: number, seconds: number];

function track(landmark: string, landmarkObject: RegExp, details: MaterialDetail, theme: Theme,
  azimuth: number, establish: CourseShot, feature: CourseShot): RacePresentationProfile {
  return { landmark, landmarkObject, details, theme, azimuth, shots: [establish, feature] };
}

export const RACE_PRESENTATION: Readonly<Record<string, RacePresentationProfile>> = {
  mk3_port: track('港口灯塔与海滨街市', /bay-cobble|bay-plank/, 'stone', daylight, 42, [27, -6, 9, 24, 58, 2.1], [116, 5, 6, 18, 54, 1.8]),
  mk1_port: track('港口拱门与石板街', /arch|port_sta.ship/, 'stone', daylight, 36, [19, 9, 12, 16, 57, 2.0], [66, -8, 6, 11, 55, 1.8]),
  mk1_farm: track('风车与牧场围栏', /wmil|hous2r/, 'earth', pasture, 58, [25, -10, 12, 17, 57, 2.1], [92, 7, 7, 13, 61, 1.65]),
  mogu: track('巨型蘑菇与木桥', /mogu.*(?:wood|bridge)|mush/, 'wood', pasture, 106, [26, 13, 15, 20, 57, 2.15], [78, 9, 9, 15, 59, 1.7]),
  mk1_sky: track('云海边的遗迹平台', /gate03|stel|guid_8/, 'stone', sky, 39, [31, -15, 16, 24, 59, 2.15], [109, -6, 9, 19, 54, 1.7]),
  mk1_volcano: track('岩浆岸与石桥缺口', /magma|volcanoC|gate04/i, 'stone', lava, 217, [18, 11, 12, 18, 57, 2.0], [97, -8, 9, 20, 58, 1.8]),
  mk1_ice: track('冰原护栏与冰川水边', /sideyb|trap_int|volcano.water/, 'ice', glacier, 112, [32, -10, 14, 23, 58, 2.1], [93, 6, 7, 15, 54, 1.7]),
  mk1_manor: track('石板庭院与喷泉', /foun|statue_7/, 'stone', daylight, 124, [17, 8, 10, 13, 55, 2.05], [56, -8, 7, 11, 55, 1.75]),
  mk1_maple: track('林道弯与枫叶坡', /gate08|tree_8|maple.*pier/, 'earth', autumn, 151, [19, -10, 10, 19, 54, 2.0], [77, 7, 8, 14, 59, 1.8]),
  mk1_factory: track('工厂栈桥与货柜', /container|streetlight|factory-claw/, 'metal', industrial, 316, [23, 7, 10, 12, 53, 2.0], [82, -5, 5, 12, 60, 1.8]),
  novice: track('小镇迎宾门与教学直道', /gate|start_sta|welcome/, 'stone', daylight, 48, [21, 8, 9, 13, 57, 1.9], [49, -6, 7, 10, 53, 1.6]),
  port: track('港湾建筑和迎宾拱门', /port_sta.arch|port_sta.ship/, 'stone', daylight, 65, [24, -10, 13, 20, 58, 2.15], [77, 8, 7, 15, 54, 1.7]),
  farm: track('木洞与牧场风车', /wmil|farm.*(?:land|wood)/, 'wood', pasture, 87, [29, 11, 13, 18, 57, 2.1], [105, -7, 8, 14, 57, 1.7]),
  sky: track('浮岛遗迹与悬空平台', /stel|guid_8|stat_3/, 'stone', sky, 126, [41, 12, 16, 20, 55, 2.3], [113, -8, 9, 16, 58, 1.6]),
  volcano: track('火山口与岩浆跨桥', /magma|vlcano|gate04/, 'stone', lava, 255, [20, -11, 12, 17, 57, 2.0], [81, 10, 9, 18, 56, 1.9]),
  ice: track('冰桥、冰墩与积雪边沿', /trap_int|sideyb|gate6/, 'ice', glacier, 154, [24, 9, 13, 20, 56, 2.1], [119, -8, 8, 17, 59, 1.8]),
  manor: track('城堡外墙与喷泉转弯', /manor.*foun|statue/, 'stone', daylight, 162, [30, -8, 12, 14, 54, 2.25], [76, 7, 6, 13, 56, 1.7]),
  maple: track('林道收费站和缓坡', /charge_80|chargr08|gate08/, 'earth', autumn, 118, [22, 10, 11, 19, 58, 2.1], [84, -8, 7, 15, 55, 1.65]),
  factory: track('机械爪和窄桥接缝', /factory-claw|container|packway/, 'metal', industrial, 285, [16, -6, 8, 13, 56, 2.05], [103, 5, 6, 13, 55, 1.85]),
  remains: track('石拱遗迹与临水弯', /remains29|remains23|remains17/, 'stone', ruins, 130, [26, 13, 12, 15, 58, 1.95], [86, -7, 8, 16, 55, 1.75]),
  pirate_ship: track('海盗船桅杆和甲板', /pirate_boat|pirate_flag|paotai/, 'wood', sky, 51, [18, -9, 16, 19, 57, 2.15], [101, 9, 10, 17, 58, 1.85]),
  cavern: track('矿灯、钟乳石与矿车栈道', /crystal|cavern.*(?:rail|lamp)/, 'stone', cavern, 208, [18, 5, 6, 13, 54, 2.05], [132, -7, 7, 14, 58, 1.9]),
  abyss: track('透明管道与下层回廊', /abyss.*(?:glass|coral|vent)/, 'metal', abyss, 174, [33, 6, 8, 22, 57, 2.2], [173, -8, 9, 22, 59, 1.9]),
  apk_port: track('海边岸线与老街', /port_sta.ship|port_sta.stat|port_sta.arch/, 'stone', daylight, 93, [27, 9, 11, 19, 56, 2.0], [73, -7, 8, 14, 59, 1.85]),
  apk_volcano: track('火山石道与喷口', /volcanoC|trap_int|火山/i, 'stone', lava, 183, [31, -10, 12, 20, 55, 2.15], [111, 7, 8, 16, 59, 1.8]),
  apk_ice: track('冰崖与雪坡入口', /gate6|seal_mov|ice.*cave/, 'ice', glacier, 141, [19, 8, 13, 16, 56, 2.2], [81, -7, 8, 15, 57, 1.65]),
  apk_manor: track('庄园石桥与庭院花圃', /manor.*(?:bridge|house|statue)/, 'stone', autumn, 73, [26, -9, 11, 20, 55, 2.1], [96, 7, 7, 14, 59, 1.7]),
};
/*! @preserve nk-sig:NyxKy */
