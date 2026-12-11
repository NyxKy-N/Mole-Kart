/* @internal nk-ref:NyxKy */
export interface CourseSpec {
  minLaps: number;
  maxLaps: number;
  minLapSec: number;
  maxTotalSec: number;
  layouts: { forward: string; reverse: string };
}

export const COURSE_CATALOG: Record<string, CourseSpec> = {
  "mk1_port": {
    "minLaps": 1,
    "maxLaps": 5,
    "minLapSec": 6,
    "maxTotalSec": 540,
    "layouts": {
      "forward": "f08d1395ed",
      "reverse": "446abdc1e0"
    }
  },
  "mk1_farm": {
    "minLaps": 1,
    "maxLaps": 5,
    "minLapSec": 6,
    "maxTotalSec": 540,
    "layouts": {
      "forward": "29bf9b7c99",
      "reverse": "d827bbc5ae"
    }
  },
  "mogu": {
    "minLaps": 1,
    "maxLaps": 5,
    "minLapSec": 6,
    "maxTotalSec": 450,
    "layouts": {
      "forward": "c40b7057fa",
      "reverse": "5b1e75a768"
    }
  },
  "mk1_sky": {
    "minLaps": 1,
    "maxLaps": 5,
    "minLapSec": 6,
    "maxTotalSec": 540,
    "layouts": {
      "forward": "262a22fcdd",
      "reverse": "e05fa05251"
    }
  },
  "mk1_volcano": {
    "minLaps": 1,
    "maxLaps": 5,
    "minLapSec": 6,
    "maxTotalSec": 540,
    "layouts": {
      "forward": "50895ac837",
      "reverse": "e4a1948036"
    }
  },
  "mk1_ice": {
    "minLaps": 1,
    "maxLaps": 5,
    "minLapSec": 6,
    "maxTotalSec": 540,
    "layouts": {
      "forward": "91b6968d95",
      "reverse": "549c329ce6"
    }
  },
  "mk1_manor": {
    "minLaps": 1,
    "maxLaps": 5,
    "minLapSec": 6,
    "maxTotalSec": 540,
    "layouts": {
      "forward": "8e4e3c8e0f",
      "reverse": "195ae16bcb"
    }
  },
  "mk1_maple": {
    "minLaps": 1,
    "maxLaps": 5,
    "minLapSec": 6,
    "maxTotalSec": 540,
    "layouts": {
      "forward": "182ae37187",
      "reverse": "6f1daff54a"
    }
  },
  "mk1_factory": {
    "minLaps": 1,
    "maxLaps": 5,
    "minLapSec": 6,
    "maxTotalSec": 540,
    "layouts": {
      "forward": "5c2b14bdc6",
      "reverse": "2e398538db"
    }
  },
  "novice": {
    "minLaps": 1,
    "maxLaps": 5,
    "minLapSec": 6,
    "maxTotalSec": 450,
    "layouts": {
      "forward": "5db846761a",
      "reverse": "9abe35a0b2"
    }
  },
  "port": {
    "minLaps": 1,
    "maxLaps": 5,
    "minLapSec": 6,
    "maxTotalSec": 450,
    "layouts": {
      "forward": "49c32765dc",
      "reverse": "79a3788ab1"
    }
  },
  "farm": {
    "minLaps": 1,
    "maxLaps": 5,
    "minLapSec": 6,
    "maxTotalSec": 450,
    "layouts": {
      "forward": "d9569e54f5",
      "reverse": "5ee73e1422"
    }
  },
  "sky": {
    "minLaps": 1,
    "maxLaps": 5,
    "minLapSec": 6,
    "maxTotalSec": 450,
    "layouts": {
      "forward": "a1ba1a3060",
      "reverse": "5bd17e958a"
    }
  },
  "volcano": {
    "minLaps": 1,
    "maxLaps": 5,
    "minLapSec": 6,
    "maxTotalSec": 720,
    "layouts": {
      "forward": "4c66de3c42",
      "reverse": "c443eb3bc0"
    }
  },
  "ice": {
    "minLaps": 1,
    "maxLaps": 5,
    "minLapSec": 6,
    "maxTotalSec": 450,
    "layouts": {
      "forward": "339284e7de",
      "reverse": "935303e4e5"
    }
  },
  "manor": {
    "minLaps": 1,
    "maxLaps": 5,
    "minLapSec": 6,
    "maxTotalSec": 450,
    "layouts": {
      "forward": "216dfc8d15",
      "reverse": "8c29ea032a"
    }
  },
  "maple": {
    "minLaps": 1,
    "maxLaps": 5,
    "minLapSec": 6,
    "maxTotalSec": 450,
    "layouts": {
      "forward": "eff606ec45",
      "reverse": "0a78ef7910"
    }
  },
  "factory": {
    "minLaps": 1,
    "maxLaps": 5,
    "minLapSec": 6,
    "maxTotalSec": 630,
    "layouts": {
      "forward": "091e55a6c1",
      "reverse": "3ff14746a8"
    }
  },
  "remains": {
    "minLaps": 1,
    "maxLaps": 5,
    "minLapSec": 6,
    "maxTotalSec": 540,
    "layouts": {
      "forward": "40bf83d7e3",
      "reverse": "c82233c446"
    }
  },
  "pirate_ship": {
    "minLaps": 1,
    "maxLaps": 5,
    "minLapSec": 6,
    "maxTotalSec": 540,
    "layouts": {
      "forward": "92be03f239",
      "reverse": "88028842ec"
    }
  },
  "cavern": {
    "minLaps": 1,
    "maxLaps": 5,
    "minLapSec": 6,
    "maxTotalSec": 645,
    "layouts": {
      "forward": "f9a3a65e8a",
      "reverse": "615445599e"
    }
  },
  "abyss": {
    "minLaps": 1,
    "maxLaps": 1,
    "minLapSec": 6,
    "maxTotalSec": 1575,
    "layouts": {
      "forward": "ce910d9d4f",
      "reverse": "0cf462fc22"
    }
  },
  "apk_port": {
    "minLaps": 1,
    "maxLaps": 5,
    "minLapSec": 6,
    "maxTotalSec": 450,
    "layouts": {
      "forward": "324ba4d78f",
      "reverse": "f008295ee6"
    }
  },
  "apk_volcano": {
    "minLaps": 1,
    "maxLaps": 5,
    "minLapSec": 6,
    "maxTotalSec": 720,
    "layouts": {
      "forward": "60ca7c933d",
      "reverse": "b3741fc275"
    }
  },
  "apk_ice": {
    "minLaps": 1,
    "maxLaps": 5,
    "minLapSec": 6,
    "maxTotalSec": 450,
    "layouts": {
      "forward": "2507c7d3f6",
      "reverse": "9eaf50a4a8"
    }
  },
  "apk_manor": {
    "minLaps": 1,
    "maxLaps": 5,
    "minLapSec": 6,
    "maxTotalSec": 450,
    "layouts": {
      "forward": "4433a30b2b",
      "reverse": "26326c2d0e"
    }
  }
};

export const VALID_CHAR_KEYS: ReadonlySet<string> = new Set(["ben","evo_kula","evo_lele","evo_momo","evo_puti","evo_rk","evo_yali","fred","heidi","kula","mmt","molele","momo","nikola","puti","rk","santa","xiaoen","yali"]);

export const VALID_CAR_KEYS: ReadonlySet<string> = new Set(["car_ben_1","car_ben_2","car_ben_3","car_ben_4","car_heidi_1","car_heidi_2","car_heidi_3","car_heidi_4","car_kula_1","car_kula_2","car_kula_3","car_kula_4","car_lele_1","car_lele_2","car_lele_3","car_lele_4","car_momo_1","car_momo_2","car_momo_3","car_momo_4","car_nikola_1","car_nikola_2","car_nikola_3","car_nikola_4","car_puti_1","car_puti_2","car_puti_3","car_puti_4","car_rk_1","car_rk_2","car_rk_3","car_rk_4","car_santa_1","car_xiaoen_1","car_xiaoen_2","car_xiaoen_3","car_xiaoen_4","car_yali_1","car_yali_2","car_yali_3","car_yali_4","fredcar01","kulacar01","mmtcar01","molelecar01","momocar01","puticar01","rkcar01","yalicar01"]);

export function getCourseSpec(trackId: string): CourseSpec | null {
  return Object.prototype.hasOwnProperty.call(COURSE_CATALOG, trackId) ? COURSE_CATALOG[trackId] : null;
}

export function getCurrentLayoutVersion(trackId: string, reversed: boolean): string {
  const spec = getCourseSpec(trackId);
  if (!spec) return '';
  return reversed ? spec.layouts.reverse : spec.layouts.forward;
}
/*! nk-origin:NyxKy */
