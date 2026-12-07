export interface CourseJumpLayout {
  start: number;
  end: number;
  fromY: number;
  toY: number;
  arc: number;
  width: number;
  speed: number;
  hidden?: boolean;
}

const factoryGap: CourseJumpLayout = { start: 506, end: 566, fromY: 31, toY: 32, arc: 10, width: 13, speed: 44 };

// Distances follow the reversed main loop from the finish line. Heights select the correct deck when roads overlap.
export const REVERSE_COURSE_JUMPS: Readonly<Record<string, CourseJumpLayout | undefined>> = {
  novice: { start: 424, end: 461, fromY: 3, toY: 10, arc: 9, width: 19, speed: 40 },
  mk1_volcano: { start: 232, end: 259, fromY: 0, toY: 0, arc: 5.2, width: 13, speed: 37, hidden: true },
  mk1_manor: { start: 135, end: 196, fromY: 3, toY: 32, arc: 17, width: 17, speed: 43 },
  volcano: { start: 687, end: 731, fromY: 2, toY: 3, arc: 10, width: 17, speed: 42 },
  sky: { start: 326, end: 357, fromY: 164, toY: 183, arc: 10, width: 17, speed: 44 },
  factory: factoryGap,
  mk1_factory: factoryGap,
};

// The water crossing is a shortcut, so its anchors use unmirrored world coordinates.
export const REVERSE_MAPLE_BRIDGE = {
  takeoff: [-67.5, -6, 134], landing: [-8, -6, 134],
  retiredRamp: [-17, -6, 134], width: 13, length: 4.8, speed: 43, arc: 10,
} as const;

export const FORWARD_COURSE_JUMPS: Readonly<Record<string, CourseJumpLayout | undefined>> = {
  mk1_volcano: { start: 1301, end: 1329, fromY: 0, toY: 0, arc: 5.2, width: 13, speed: 37, hidden: true },
  volcano: { start: 858, end: 901, fromY: 3, toY: 2, arc: 9, width: 18, speed: 42 },
};
