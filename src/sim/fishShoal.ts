// The shoal: a shared goal, loose spacing, turns that run through it, and drawing together when something comes.
import type { DriveContext, Group } from './fishDrives';
import { angle, clamp } from './fishMath';

/** Seconds a shoal stays by one goal. */
const GOAL_SECONDS = [22, 40] as const;
/** m/s at which a change of heading runs through a shoal, from the fish nearest the new goal. */
const TURN_WAVE = 0.14;
/** Metres a shoal's anchor moves each second toward its goal, calm and alarmed. */
const ANCHOR_SPEED = 0.022;
const ANCHOR_FLIGHT = 0.065;
/** Metres it flees from what alarmed it. */
const FLIGHT = 0.11;
/** Metres a second a shoal's anchor moves when the cursor draws it. */
const ANCHOR_DRAWN = 0.07;
/** A fish this much longer than a shoal's, or this much faster than its cruise, alarms it. */
const BIG = 1.6;
const FAST = 2.5;
/** Metres from the middle of a shoal at which such a fish alarms it, besides 0.6 of its own length. */
const ALARM_RANGE = 0.14;
/** Seconds a fright lasts, however long what caused it stays. */
const STARTLE_SECONDS = 4;
/** A fish passing above or below alarms less than one coming alongside: its height counts this many times. */
const ALARM_FLATTEN = 1.8;
/** Seconds for an alarm to die down to a third. */
const ALARM_FADE = 6;
/** Spacing between shoal mates, in body lengths, calm and bunched. */
const SPACING = [2.3, 1.25] as const;
/** Distance from the middle within which a shoal fish is content, in body lengths, calm and bunched. */
const COMFORT = [2.2, 0.8] as const;
/** Body lengths from the middle beyond which a fish hurries back. */
const STRAGGLING = 3.2;
/** Metres a shoal drawn to the cursor leaves round a bolder fish there, and how briskly it gives way (1/s). */
const ROOM_FOR_BOLD = 0.13;
const BOLD_PUSH = 0.7;

export function createShoaling(tank: DriveContext) {
  const { specs, water, fish, intents, interests, groups, reactions, wish, clock, rng, between, within, heightInBand } =
    tank;
  const { d } = water;
  const reef = interests.filter((thing) => thing.kind === 'coral');
  /** The fish that come to the cursor on their own. */
  const bold = specs.flatMap((spec, k) => (spec.cursor?.manner === 'curious' && spec.style !== 'shoal' ? [k] : []));

  /** A place for a shoal to hang: above and in front of a piece of the reef. */
  function chooseGoal(group: Group): void {
    const k = group.members[0]!;
    const margin = water.length[k]! * 3;
    for (let attempt = 0; attempt < 30; attempt++) {
      const by = reef[Math.floor(rng() * reef.length)];
      const x = clamp((by?.x ?? between(-0.3, 0.3)) + between(-0.12, 0.12), d.width / 2 - margin - 0.08);
      const z = Math.min(
        d.depth / 2 - margin,
        Math.max(-d.depth / 2 + margin, (by?.z ?? 0) + between(-0.14, 0.05)),
      );
      const y = heightInBand(k, x, z);
      group.goalX = x;
      group.goalY = y;
      group.goalZ = z;
      const room = water.length[k]! * 1.5;
      // Room all round it, and a move worth making.
      if (
        water.isOpen(k, x, y - room, z) &&
        water.isOpen(k, x - room, y, z) &&
        water.isOpen(k, x + room, y, z) &&
        (attempt > 15 || Math.abs(x - group.anchorX) > 0.2)
      ) break;
    }
    group.goalSeconds = within(GOAL_SECONDS);
  }

  /** Turns the whole shoal, the change running through it from the fish foremost in the new direction. */
  function turnShoal(group: Group, heading: number): void {
    group.headingBefore = group.heading;
    group.heading = group.heading + angle(heading - group.heading);
    group.turnedAt = clock.time;
    let best = -Infinity;
    for (const k of group.members) {
      const along = fish[k]!.x * Math.cos(heading) - fish[k]!.z * Math.sin(heading);
      if (along > best) {
        best = along;
        group.originX = fish[k]!.x;
        group.originZ = fish[k]!.z;
      }
    }
  }

  /** Once a step for each group: where it is, where it is going, and whether anything has come too close. */
  function mind(group: Group, dt: number): void {
    const first = group.members[0]!, spec = specs[first]!;
    if (spec.style !== 'shoal') return;
    group.x = group.y = group.z = 0;
    for (let n = 0; n < group.members.length; n++) {
      const f = fish[group.members[n]!]!;
      group.x += f.x / group.members.length;
      group.y += f.y / group.members.length;
      group.z += f.z / group.members.length;
    }

    for (let i = 0; i < fish.length; i++) {
      if (groups[i] === group) continue;
      const big = water.length[i]! > BIG * water.length[first]!;
      const fast = Math.abs(fish[i]!.speed) > FAST * spec.cruise;
      if (!big && !fast) continue;
      const dx = group.x - fish[i]!.x, dy = group.y - fish[i]!.y, dz = group.z - fish[i]!.z;
      const distance = Math.hypot(dx, dy * ALARM_FLATTEN, dz);
      const range = ALARM_RANGE + 0.6 * water.length[i]!;
      // It has to leave well out of range before it can frighten again.
      if (distance > range * 1.5) group.close[i] = 0;
      if (distance > range || group.close[i]) continue;
      group.close[i] = 1;
      group.startle = STARTLE_SECONDS;
      const flat = Math.hypot(dx, dz) || 1;
      group.awayX = dx / flat;
      group.awayZ = dz / flat;
      // Off the way they face by much: they swing round to leave.
      const away = Math.atan2(-group.awayZ, group.awayX);
      if (group.alarm < 0.05 && Math.abs(angle(away - group.heading)) > 1.2) turnShoal(group, away);
    }
    group.startle -= dt;
    group.alarm = group.startle > 0 ? Math.min(1, group.alarm + 2 * dt) : group.alarm * Math.exp(-dt / ALARM_FADE);

    group.goalSeconds -= dt;
    if (group.goalSeconds <= 0) {
      chooseGoal(group);
      const dx = group.goalX - group.anchorX, dz = group.goalZ - group.anchorZ;
      // Heads turn the way the shoal is going, mostly across the tank, where the viewer sees them side on.
      if (Math.hypot(dx, dz) > 0.08) turnShoal(group, Math.atan2(-dz * 0.5, dx));
    }

    const flight = FLIGHT * group.alarm;
    const margin = water.length[first]! * 3;
    let tx = clamp(group.goalX + group.awayX * flight, d.width / 2 - margin);
    let tz = clamp(group.goalZ + group.awayZ * flight, d.depth / 2 - margin);
    let ty = group.goalY;
    let speed = ANCHOR_SPEED + (ANCHOR_FLIGHT - ANCHOR_SPEED) * group.alarm;
    // Curiosity draws it from its goal to beside the cursor.
    let drawn = 0;
    for (let n = 0; n < group.members.length; n++) drawn += reactions.engaged[group.members[n]!]! / group.members.length;
    if (drawn > 0) {
      const keep = spec.cursor!.keep;
      const distance = Math.max(1e-4, reactions.distanceFrom(group.anchorX, group.anchorY, group.anchorZ));
      const share = Math.min(1, drawn * 1.5);
      const point = reactions.point;
      tx += (point.x + ((group.anchorX - point.x) / distance) * keep - tx) * share;
      ty += (point.y + ((group.anchorY - point.y) / distance) * keep - ty) * share;
      tz += (point.z + ((group.anchorZ - point.z) / distance) * keep - tz) * share;
      speed += (ANCHOR_DRAWN - speed) * share;
    }
    const dx = tx - group.anchorX, dy = ty - group.anchorY, dz = tz - group.anchorZ;
    const distance = Math.hypot(dx, dy, dz);
    const share = distance > 0 ? Math.min(1, (speed * dt) / distance) : 0;
    group.anchorX += dx * share;
    group.anchorY += dy * share;
    group.anchorZ += dz * share;
  }

  /** One of a shoal: loosely with the others near the anchor, heading as they do. */
  function shoal(k: number, dt: number): void {
    const spec = specs[k]!, f = fish[k]!, intent = intents[k]!, group = groups[k]!;
    const length = water.length[k]!;
    const alarm = group.alarm;
    const spacing = length * (SPACING[0] + (SPACING[1] - SPACING[0]) * alarm);
    const comfort = length * (COMFORT[0] + (COMFORT[1] - COMFORT[0]) * alarm);

    const drawn = reactions.engaged[k]!;

    let ux = 0, uy = 0, uz = 0;
    // Toward the anchor, gently, once well off it.
    let dx = group.anchorX - f.x, dy = group.anchorY - f.y, dz = group.anchorZ - f.z;
    let distance = Math.hypot(dx, dy, dz);
    if (distance > comfort * 0.6) {
      const pull =
        (Math.min(1, (distance - comfort * 0.6) / 0.22) * spec.cruise * (1 + alarm) * (1 - 0.7 * drawn)) / distance;
      ux += dx * pull;
      uy += dy * pull;
      uz += dz * pull;
    }
    // Toward the others.
    dx = group.x - f.x;
    dy = group.y - f.y;
    dz = group.z - f.z;
    const fromMiddle = Math.hypot(dx, dy, dz);
    if (fromMiddle > comfort) {
      const pull = ((fromMiddle - comfort) * (0.35 + 1.6 * alarm) * (1 - 0.7 * drawn)) / fromMiddle;
      ux += dx * pull;
      uy += dy * pull;
      uz += dz * pull;
    }
    // Away from any that is too near, and the way the near ones point.
    let hx = 0, hz = 0;
    for (let n = 0; n < group.members.length; n++) {
      const i = group.members[n]!;
      if (i === k) continue;
      const other = fish[i]!;
      dx = f.x - other.x;
      dy = f.y - other.y;
      dz = f.z - other.z;
      distance = Math.hypot(dx, dy, dz);
      if (distance < spacing && distance > 0) {
        const push = ((1 - distance / spacing) * 0.045) / distance;
        ux += dx * push;
        uy += dy * push;
        uz += dz * push;
      }
      if (distance < spacing * 2) {
        hx += Math.cos(other.yaw);
        hz += Math.sin(other.yaw);
      }
    }
    // Its own small wanderings.
    const q = intent.quirk * 2 * Math.PI;
    ux += 0.005 * Math.sin(clock.time * (0.41 + 0.2 * intent.quirk) + q);
    uy += 0.003 * Math.sin(clock.time * (0.53 - 0.2 * intent.quirk) + q * 3);
    uz += 0.005 * Math.sin(clock.time * (0.33 + 0.25 * intent.quirk) + q * 5);
    ux += group.awayX * 0.03 * alarm;
    uz += group.awayZ * 0.03 * alarm;
    // Curious: in or out to its own distance from the cursor, and slowly round it.
    let toCursor = 0, sure = 0;
    if (drawn > 0) {
      const from = Math.max(1e-4, reactions.nearest(k));
      const point = reactions.point;
      const ax = (f.x - point.x) / from, ay = (f.y - point.y) / from, az = (f.z - point.z) / from;
      const ring = spec.cursor!.keep * (0.85 + 0.45 * intent.quirk);
      // Out from too near more briskly than in from too far: the distance is one of respect.
      const pull = drawn * clamp((ring - from) * (from < ring ? 1.6 : 0.7), spec.cruise * 1.3);
      const round = drawn * (intent.quirk > 0.5 ? 0.006 : -0.006);
      ux += ax * pull - ay * round;
      uy += ay * pull * 0.6 + ax * round;
      uz += az * pull;
      toCursor = Math.atan2(point.z === f.z ? 0 : f.z - point.z, point.x - f.x);
      // It makes room for a bolder fish that has come to look too, rather than standing in its way.
      for (let n = 0; n < bold.length; n++) {
        const other = fish[bold[n]!]!;
        const dx = f.x - other.x, dy = f.y - other.y, dz = f.z - other.z;
        const apart = Math.hypot(dx, dy, dz);
        if (apart >= ROOM_FOR_BOLD || apart === 0) continue;
        const push = (drawn * (ROOM_FOR_BOLD - apart) * BOLD_PUSH) / apart;
        ux += dx * push;
        uy += dy * push;
        uz += dz * push;
      }
      // Right above or below it there is no telling which way it lies.
      sure = drawn * Math.min(1, Math.hypot(ax, az) * 2);
    }

    const ease = Math.min(1, dt / (0.6 - 0.35 * alarm));
    intent.urgeX += (ux - intent.urgeX) * ease;
    intent.urgeY += (uy - intent.urgeY) * ease;
    intent.urgeZ += (uz - intent.urgeZ) * ease;

    // A turn reaches this fish after a moment, later the farther it is from where it began.
    const late = Math.hypot(f.x - group.originX, f.z - group.originZ) / TURN_WAVE + 0.9 * intent.quirk;
    let face = clock.time - group.turnedAt > late * (1 - 0.6 * alarm) ? group.heading : group.headingBefore;
    face += 0.5 * Math.sin(clock.time * (0.21 + 0.13 * intent.quirk) + q * 2);
    // And it leans toward the way its neighbours point.
    if (hx !== 0 || hz !== 0) face += 0.3 * (1 - drawn) * angle(Math.atan2(hz, hx) - face);
    face += sure * angle(toCursor + 0.25 * Math.sin(clock.time * 0.3 + q) - face);

    const fx = Math.cos(face), fz = -Math.sin(face);
    const across = Math.hypot(intent.urgeX, intent.urgeZ);
    wish.turn = 0.35 + 0.5 * alarm;
    wish.beat = 1;
    wish.look = length * 1.5;
    // Curiosity takes it higher or lower more briskly than its own wandering does.
    wish.driftY = clamp(intent.urgeY, 0.014 + 0.018 * drawn);
    wish.pitch = clamp(Math.atan2(intent.urgeY, Math.max(across, 0.03)), 0.25 + 0.15 * drawn);
    const straggling = fromMiddle > length * STRAGGLING;
    const along = intent.urgeX * fx + intent.urgeZ * fz;
    // Somewhere to get to: far off, or a way to go that the fins cannot manage while facing with the others.
    if (straggling || across > 0.028) {
      const sx = straggling ? (group.x - f.x) / fromMiddle : 0, sz = straggling ? (group.z - f.z) / fromMiddle : 0;
      wish.yaw = Math.atan2(-(intent.urgeZ + fz * 0.014 + sz * 0.05), intent.urgeX + fx * 0.014 + sx * 0.05);
      wish.speed = straggling
        ? spec.cruise * 1.7
        : Math.min(spec.cruise * (1 + alarm) * intent.pace, across);
      if (straggling) {
        wish.turn = 0.7;
        // Up and over whatever is between: a little above the others.
        wish.pitch = Math.atan2(group.y + length - f.y, Math.hypot(group.x - f.x, group.z - f.z));
        wish.driftY = clamp(group.y + length * 0.5 - f.y, 0.014);
      }
      return;
    }
    // Hanging: facing with the others, sculling about.
    wish.steer = false;
    wish.yaw = face;
    wish.speed = Math.min(0.02, Math.max(-0.008, along + 0.004 * intent.pace));
    wish.driftX = clamp(intent.urgeX - along * fx, 0.012);
    wish.driftZ = clamp(intent.urgeZ - along * fz, 0.012);
  }

  /** The first goal and heading of a shoal, before its fish are placed. */
  function begin(group: Group): void {
    group.anchorX = 0;
    chooseGoal(group);
    group.anchorX = group.goalX;
    group.anchorY = group.goalY;
    group.anchorZ = group.goalZ;
    group.heading = group.headingBefore = rng() < 0.5 ? 0 : Math.PI;
  }

  return { begin, mind, shoal };
}
