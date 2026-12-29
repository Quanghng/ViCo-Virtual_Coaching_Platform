/** Limb angles are in degrees: 0 hangs straight down, positive points forward. */
type Pose = [lean: number, armA: number, foreA: number, armB: number, foreB: number, thighA: number, shinA: number, thighB: number, shinB: number, lift: number];

export const CLIP_SECONDS = 8;
export const GROUND = 400;

const keyframes: [time: number, pose: Pose][] = [
  [0, [2, 10, 20, -10, 5, 5, 0, -5, -8, 0]],
  [1.2, [12, 50, 110, -45, -10, 45, -5, -22, -45, 0]],
  [2.3, [35, -50, -35, -62, -45, 70, -25, 35, -55, 0]],
  [3, [12, 120, 145, 60, 90, 70, 10, -18, -28, 10]],
  [3.8, [8, 125, 115, -95, -100, 82, 76, -75, -86, 120]],
  [4.8, [24, 80, 95, -60, -75, 48, 5, -25, -75, 0]],
  [5.8, [15, 90, 95, -80, -85, 75, 0, -48, -80, 0]],
  [6.8, [8, 60, 80, -60, -50, 30, -5, -25, -50, 0]],
  [8, [-4, 160, 170, -155, -168, 8, 4, -10, -10, 0]],
];

function poseAt(time: number): Pose {
  const next = Math.max(1, keyframes.findIndex(([at]) => at >= time));
  const [[from, a], [to, b]] = [keyframes[next - 1], keyframes[next]];
  const share = (time - from) / (to - from);
  const eased = share * share * (3 - 2 * share);
  return a.map((value, index) => value + (b[index] - value) * eased) as Pose;
}

type Point = [x: number, y: number];
const move = ([x, y]: Point, angle: number, length: number): Point =>
  [x + length * Math.sin((angle * Math.PI) / 180), y + length * Math.cos((angle * Math.PI) / 180)];
// Rounded, so the server and the browser render the same markup.
const line = (...points: Point[]) => `M${points.map((point) => point.map((n) => n.toFixed(1)).join(" ")).join("L")}`;

/** The figure at a moment of the clip, its hips at `x`, standing on GROUND unless it is in the air. */
export function figureAt(time: number, x: number) {
  const [lean, armA, foreA, armB, foreB, thighA, shinA, thighB, shinB, lift] = poseAt(time);
  const leg = (hip: Point, thigh: number, shin: number): Point[] => {
    const knee = move(hip, thigh, 78);
    const ankle = move(knee, shin, 78);
    return [hip, knee, ankle, move(ankle, shin + 75, 20)];
  };
  const reach = (thigh: number, shin: number) => Math.max(...leg([0, 0], thigh, shin).map(([, y]) => y));
  const hip: Point = [x, GROUND - lift - Math.max(reach(thighA, shinA), reach(thighB, shinB))];
  const neck = move(hip, 180 - lean, 96);
  const arm = (upper: number, fore: number) => {
    const elbow = move(neck, upper, 54);
    return line(neck, elbow, move(elbow, fore, 52));
  };
  const [cx, cy] = move(neck, 180 - lean, 31);
  return {
    head: { cx: cx.toFixed(1), cy: cy.toFixed(1) },
    body: line(hip, neck) + arm(armA, foreA) + arm(armB, foreB) + line(...leg(hip, thighA, shinA)) + line(...leg(hip, thighB, shinB)),
  };
}
