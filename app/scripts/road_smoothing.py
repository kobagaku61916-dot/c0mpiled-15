"""Geometry-checked string pulling and optional circular corner fillets.

Output remains a polyline. Radius is a design assumption, not a flight dynamics
certificate. Corners that cannot fit that radius are retained and reported.
"""
import math


TURN_RADIUS_M = 10.0
MAX_ARC_STEP_RADIANS = math.radians(5)


def turn_angle(a, b, c):
    ux, uz = b[0]-a[0], b[2]-a[2]
    vx, vz = c[0]-b[0], c[2]-b[2]
    return math.atan2(abs(ux*vz-uz*vx), ux*vx+uz*vz)


def shortcut_run(points, valid):
    """Farthest visible waypoint without sharpening any retained original corner."""
    if len(points) < 3:
        return points[:]
    # Canonical orientation gives a reversed request the same physical geometry.
    reverse = tuple(points[0]) > tuple(points[-1])
    source = points[::-1] if reverse else points
    caps = [0.] + [turn_angle(a,b,c) for a,b,c in zip(source,source[1:],source[2:])] + [0.]
    result, anchor = [source[0]], 0
    while anchor < len(source) - 1:
        def admissible(target):
            if len(result)>1 and turn_angle(result[-2],source[anchor],source[target]) > caps[anchor]+1e-9:
                return False
            # Look ahead to the next original edge. This guarantees that the next
            # iteration has a valid fallback, even when no longer shortcut fits.
            if target<len(source)-1 and turn_angle(source[anchor],source[target],source[target+1]) > caps[target]+1e-9:
                return False
            return valid(source[anchor],source[target])
        target = len(source) - 1
        while target > anchor + 1 and not admissible(target):
            target -= 1
        if not admissible(target):
            raise AssertionError('No angle-preserving shortcut fallback')
        result.append(source[target])
        anchor = target
    return result[::-1] if reverse else result


def corner_arc(a, b, c, radius):
    """Tangent circular fillet with disjoint trims on adjacent corners."""
    ux, uz = b[0] - a[0], b[2] - a[2]
    vx, vz = c[0] - b[0], c[2] - b[2]
    incoming, outgoing = math.hypot(ux, uz), math.hypot(vx, vz)
    if incoming == 0 or outgoing == 0:
        return None
    ux, uz, vx, vz = ux/incoming, uz/incoming, vx/outgoing, vz/outgoing
    angle = math.acos(max(-1., min(1., ux*vx + uz*vz)))
    if angle < 1e-7:
        return [], 0.
    if math.pi - angle < 1e-7:
        return None
    trim = radius * math.tan(angle/2)
    # Each corner consumes < half an edge, so neighbouring fillets cannot cross.
    if trim > .45 * min(incoming, outgoing):
        return None
    sign = 1 if ux*vz - uz*vx > 0 else -1
    entry = [b[0] - trim*ux, b[1], b[2] - trim*uz]
    exit_point = [b[0] + trim*vx, b[1], b[2] + trim*vz]
    cx, cz = entry[0] - sign*uz*radius, entry[2] + sign*ux*radius
    start = math.atan2(entry[2] - cz, entry[0] - cx)
    count = max(1, math.ceil(angle/MAX_ARC_STEP_RADIANS), math.ceil(radius*angle/2))
    arc = [[cx + radius*math.cos(start + sign*angle*i/count), b[1],
            cz + radius*math.sin(start + sign*angle*i/count)] for i in range(count+1)]
    arc[0], arc[-1] = entry, exit_point
    arc = [[round(value, 6) for value in point] for point in arc]
    # Tube around each chord covers the ideal arc, including coordinate rounding.
    deviation = radius*(1-math.cos(angle/count/2)) + 0.000002
    return arc, deviation


def smooth_horizontal(points, valid, arc_valid, radius=TURN_RADIUS_M):
    """Keep endpoints and vertical transitions; process level runs independently."""
    if not math.isfinite(radius) or radius <= 0:
        raise ValueError('Turn radius must be finite and positive')
    if len(points) < 2:
        return points[:], {'input_vertices': len(points), 'shortcut_vertices': len(points),
                           'output_vertices': len(points), 'rounded_corners': 0, 'retained_corners': 0}
    output, run = [], [points[0]]
    stats = {'input_vertices': len(points), 'shortcut_vertices': 0,
             'rounded_corners': 0, 'retained_corners': 0}

    def finish_run():
        short = shortcut_run(run, valid)
        stats['shortcut_vertices'] += len(short)
        rounded = [short[0]]
        for a, b, c in zip(short, short[1:], short[2:]):
            candidate = corner_arc(a, b, c, radius)
            if candidate is not None and not candidate[0]:
                continue
            if candidate is not None:
                arc, deviation = candidate
                # Check connectors too: rounding coordinates must not leave the road.
                if (valid(a, arc[0]) and valid(arc[-1], c)
                        and all(arc_valid(p, q, deviation) for p, q in zip(arc, arc[1:]))):
                    rounded.extend(arc)
                    stats['rounded_corners'] += 1
                    continue
            rounded.append(b)
            stats['retained_corners'] += 1
        if len(short) > 1:
            rounded.append(short[-1])
        output.extend(rounded)

    for point in points[1:]:
        if point[1] != run[-1][1]:
            finish_run()
            run = [point]
        else:
            run.append(point)
    finish_run()
    # Full emitted polyline is authoritative, including between adjacent fillets.
    if not all(valid(a, b) for a, b in zip(output, output[1:])):
        raise AssertionError('Smoothed polyline failed continuous geometry validation')
    stats['output_vertices'] = len(output)
    return output, stats
